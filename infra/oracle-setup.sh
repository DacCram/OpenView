#!/usr/bin/env bash
# OpenView setup for Ubuntu 22.04/24.04 (ARM64 or x86_64) on Oracle Always Free.
# Usage:  REPO_URL=https://github.com/<you>/OpenView.git TUNNEL_TOKEN=<token> bash oracle-setup.sh
# No inbound ports are required: cloudflared makes an outbound tunnel.
set -euo pipefail

REPO_URL="${REPO_URL:-}"
INSTALL_DIR="${INSTALL_DIR:-$HOME/OpenView}"
TUNNEL_TOKEN="${TUNNEL_TOKEN:-}"

if [ -z "$REPO_URL" ] && [ ! -d "$INSTALL_DIR/.git" ]; then
  echo "Set REPO_URL, e.g. REPO_URL=https://github.com/you/OpenView.git" >&2
  exit 1
fi

echo "==> Installing Docker Engine + compose plugin"
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl git
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo apt-get install -y git docker-compose-plugin 2>/dev/null || true
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER" || true

# Use sudo for docker in this session (group change needs re-login).
DOCKER="docker"
if ! docker info >/dev/null 2>&1; then DOCKER="sudo docker"; fi

echo "==> Fetching repo into $INSTALL_DIR"
if [ -d "$INSTALL_DIR/.git" ]; then
  git -C "$INSTALL_DIR" pull --ff-only
else
  git clone "$REPO_URL" "$INSTALL_DIR"
fi
cd "$INSTALL_DIR"

echo "==> Preparing .env"
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi
# Container uses /data/openview.db (set in compose); drop any local path override.
if [ -n "$TUNNEL_TOKEN" ]; then
  sed -i '/^TUNNEL_TOKEN=/d' .env
  echo "TUNNEL_TOKEN=$TUNNEL_TOKEN" >> .env
fi
if ! grep -q '^TUNNEL_TOKEN=.\+' .env; then
  echo
  echo "TUNNEL_TOKEN is missing. Edit $INSTALL_DIR/.env, add TUNNEL_TOKEN=<token>,"
  echo "also set CORS_ORIGINS to your Pages URL, then run:"
  echo "  cd $INSTALL_DIR/infra && $DOCKER compose up -d --build"
  exit 1
fi
chmod 600 .env

echo "==> Starting stack"
cd infra
$DOCKER compose up -d --build
$DOCKER compose ps
echo
echo "Done. Check:  $DOCKER compose -f $INSTALL_DIR/infra/docker-compose.yml logs -f"
echo "Note: if Oracle's Ubuntu iptables blocks nothing outbound you need no firewall changes."
