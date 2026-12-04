#!/usr/bin/env bash
# OpenView setup for Ubuntu 22.04/24.04 (ARM64 or x86_64), e.g. Oracle Always Free.
#
#   REPO_URL=https://github.com/DacCram/OpenView.git bash oracle-setup.sh
#   (optional) TUNNEL_TOKEN=<token>      start the bundled cloudflared container
#   (optional) OPENVIEW_HOST_PORT=8000   preferred loopback port for the api
#   (optional) INSTALL_DIR=$HOME/OpenView
#
# Safe on a VM that already runs other services:
#   - never touches iptables/ufw/firewalld, never stops/removes other containers
#   - never binds host ports 80/443; the api is published on 127.0.0.1 only
#   - if the chosen port is taken by something else, picks the next free one
#   - installs Docker only if missing; idempotent (re-run to update/redeploy)
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/DacCram/OpenView.git}"
INSTALL_DIR="${INSTALL_DIR:-$HOME/OpenView}"
TUNNEL_TOKEN="${TUNNEL_TOKEN:-}"
WANT_PORT="${OPENVIEW_HOST_PORT:-}"

say() { printf '==> %s\n' "$*"; }

port_in_use() {  # 0 if something is listening on TCP port $1 (any address)
  if command -v ss >/dev/null 2>&1; then
    ss -H -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"
  else
    (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
  fi
}

# ---------- Docker (only install if missing) ----------
INSTALLED_DOCKER=0
if ! command -v docker >/dev/null 2>&1; then
  say "Docker not found: installing Docker Engine"
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl git
  curl -fsSL https://get.docker.com | sudo sh
  INSTALLED_DOCKER=1
else
  say "Docker already installed: $(docker --version)"
fi
command -v git >/dev/null 2>&1 || { sudo apt-get update -y && sudo apt-get install -y git; }

DOCKER="docker"
if ! docker info >/dev/null 2>&1; then DOCKER="sudo docker"; fi
if ! $DOCKER info >/dev/null 2>&1; then
  sudo systemctl enable --now docker
fi
if ! $DOCKER compose version >/dev/null 2>&1; then
  say "Installing docker compose plugin"
  sudo apt-get update -y && sudo apt-get install -y docker-compose-plugin
fi
if [ "$INSTALLED_DOCKER" = 1 ]; then
  sudo usermod -aG docker "$USER" || true   # takes effect on next login
fi

# ---------- Repo ----------
say "Fetching repo into $INSTALL_DIR"
if [ -d "$INSTALL_DIR/.git" ]; then
  git -C "$INSTALL_DIR" pull --ff-only || echo "WARN: git pull failed (local changes?); continuing with current checkout" >&2
else
  git clone "$REPO_URL" "$INSTALL_DIR"
fi
cd "$INSTALL_DIR"

# ---------- .env ----------
say "Preparing .env"
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi
chmod 600 .env
set_env() {  # set_env KEY VALUE: replace or append, without touching other lines
  if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi
}
if [ -n "$TUNNEL_TOKEN" ]; then set_env TUNNEL_TOKEN "$TUNNEL_TOKEN"; fi

# ---------- Host port (loopback only) ----------
CUR_PORT="${WANT_PORT:-$(sed -n 's/^OPENVIEW_HOST_PORT=//p' .env | tail -n1)}"
CUR_PORT="${CUR_PORT:-8000}"
OWN_PORT="$($DOCKER port openview-api 8000/tcp 2>/dev/null | head -n1 | sed 's/.*://' || true)"
if [ -n "$OWN_PORT" ] && [ "$OWN_PORT" = "$CUR_PORT" ]; then
  say "Port $CUR_PORT is already ours (openview-api); keeping it"
elif port_in_use "$CUR_PORT"; then
  NEW="$CUR_PORT"
  while port_in_use "$NEW"; do NEW=$((NEW + 1)); done
  echo "Port $CUR_PORT is occupied by another service; using $NEW instead."
  CUR_PORT="$NEW"
fi
set_env OPENVIEW_HOST_PORT "$CUR_PORT"

# compose reads infra/.env for ${...} interpolation; link it to the repo-root .env
ln -sfn ../.env infra/.env

# ---------- Start ----------
PROFILE_ARGS=()
if grep -q '^TUNNEL_TOKEN=.\+' .env; then
  PROFILE_ARGS=(--profile tunnel)
  say "TUNNEL_TOKEN found: bundled cloudflared will run"
else
  say "No TUNNEL_TOKEN: starting api only (use host Caddy/cloudflared, see SETUP_AND_DEPLOY.md)"
fi

say "Starting stack (build on ARM64 takes a few minutes the first time)"
cd infra
$DOCKER compose "${PROFILE_ARGS[@]}" up -d --build
$DOCKER compose "${PROFILE_ARGS[@]}" ps

say "Waiting for http://127.0.0.1:$CUR_PORT/api/health"
ok=0
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$CUR_PORT/api/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 2
done
if [ "$ok" = 1 ]; then
  echo "API healthy on 127.0.0.1:$CUR_PORT"
else
  echo "API did not become healthy in 120s. Check: cd $INSTALL_DIR/infra && $DOCKER compose logs api" >&2
  exit 1
fi

cat <<MSG

Done. The API listens on loopback only: 127.0.0.1:$CUR_PORT
Expose it with ONE of (details in SETUP_AND_DEPLOY.md):
  Caddy (host):        api.yourdomain.com { reverse_proxy 127.0.0.1:$CUR_PORT }
  cloudflared (host):  public hostname -> HTTP localhost:$CUR_PORT
  bundled cloudflared: re-run with TUNNEL_TOKEN=<token> (no host port needed)
Remember to set CORS_ORIGINS in $INSTALL_DIR/.env, then: cd $INSTALL_DIR/infra && $DOCKER compose up -d
Logs: cd $INSTALL_DIR/infra && $DOCKER compose logs -f
MSG
