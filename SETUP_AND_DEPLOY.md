# OpenView: Setup and Deploy ($0/month)

Architecture: browser -> Cloudflare (static web) -> `https://api.yourdomain.com` -> (Caddy **or** Cloudflare Tunnel) -> `openview-api` container on an Oracle Always Free ARM64 VM.

The api container publishes **only `127.0.0.1:8000`** (never `0.0.0.0`, never ports 80/443), so it coexists with whatever already runs on the VM. Pick one way to expose it (section 3): host Caddy, host cloudflared, or the bundled cloudflared container.

Prerequisites: this repo on GitHub (`https://github.com/DacCram/OpenView.git`), a Cloudflare account, a domain managed in Cloudflare, an Oracle Cloud account.

## 1. Create the Oracle Always Free VM
1. Oracle Cloud Console -> Compute -> Instances -> Create instance.
2. Image: Canonical Ubuntu 24.04 (aarch64). Shape: Ampere `VM.Standard.A1.Flex`, 1 OCPU / 6 GB RAM is plenty (free tier allows up to 4 OCPU / 24 GB).
3. Networking: default VCN with a public subnet and public IPv4.
4. Add SSH keys: generate one (`ssh-keygen -t ed25519`) or upload your public key. Save the private key.
5. Create. If you get "Out of capacity", retry later or try another availability domain.
6. Ingress: SSH (22) only for the tunnel options. Option A (Caddy) additionally needs 80/443 open, which an existing Caddy setup already has.

## 2. SSH in
```bash
ssh -i ~/.ssh/<your-key> ubuntu@<VM_PUBLIC_IP>
```

## 3. Run the setup script, then expose the API
```bash
curl -fsSL https://raw.githubusercontent.com/DacCram/OpenView/main/infra/oracle-setup.sh -o oracle-setup.sh
REPO_URL=https://github.com/DacCram/OpenView.git bash oracle-setup.sh
```
(Private repo: clone it yourself first with a deploy key or token, then run `bash OpenView/infra/oracle-setup.sh`.)

What the script does, and does not do:
- Installs Docker + compose plugin **only if missing**. Never touches iptables/ufw, other containers, or ports 80/443.
- Clones (or `git pull --ff-only`s) `~/OpenView`, creates `.env` from `.env.example`, builds and starts the `api` service, then waits for `http://127.0.0.1:<port>/api/health`.
- Host port: `OPENVIEW_HOST_PORT` (default 8000). If that port is held by something else, it picks the next free port and records it in `.env` as `OPENVIEW_HOST_PORT`. Re-running is safe (idempotent); if the port is already ours it keeps it.
- Links `infra/.env -> ../.env` so compose can interpolate `OPENVIEW_HOST_PORT` / `TUNNEL_TOKEN`.

Verify on the VM:
```bash
cd ~/OpenView/infra && docker compose ps     # openview-api should be "healthy"
curl -s http://127.0.0.1:8000/api/health     # {"status":"ok",...}  (use your OPENVIEW_HOST_PORT)
```

Now give the API a public HTTPS hostname. Choose ONE:

### Option A: host Caddy (3 lines)
Add to your existing `/etc/caddy/Caddyfile` (use your `OPENVIEW_HOST_PORT` if not 8000), then `sudo systemctl reload caddy`:
```
api.yourdomain.com {
    reverse_proxy 127.0.0.1:8000
}
```
Point DNS `api` (A record, DNS-only or proxied) at the VM public IP. Caddy gets the certificate automatically and proxies WebSockets (`/ws`) with no extra config.

### Option B: cloudflared already running on the host
In Cloudflare Zero Trust -> Networks -> Tunnels -> your existing tunnel -> Public Hostname -> Add: subdomain `api`, your domain, Type `HTTP`, URL `localhost:8000` (your `OPENVIEW_HOST_PORT`). Nothing else changes; no extra container and no inbound ports.

### Option C: bundled cloudflared container (new tunnel, no host port needed)
1. Zero Trust -> Networks -> Tunnels -> Create a tunnel -> Cloudflared, name it `openview`. Copy only the **token**.
2. Public Hostname: subdomain `api`, your domain, Type `HTTP`, URL `api:8000` (compose service name, not localhost).
3. On the VM: `TUNNEL_TOKEN=<token> bash ~/OpenView/infra/oracle-setup.sh` (or put `TUNNEL_TOKEN=` in `~/OpenView/.env` and run `cd ~/OpenView/infra && docker compose --profile tunnel up -d`).

Then check `curl https://api.yourdomain.com/api/health`.

## 5. Deploy the web app on Cloudflare
`VITE_API_BASE` (e.g. `https://api.yourdomain.com`, no trailing slash) is baked in at build time, so it must be set when the build runs.

### 5a. Cloudflare Workers Static Assets (wrangler)
`apps/web/wrangler.jsonc` is already configured (name `openview`, `assets.directory ./dist`, SPA fallback via `not_found_handling: single-page-application`, `compatibility_date 2026-01-01`). From `apps/web`:
```bash
npm install
npx wrangler login                      # once
VITE_API_BASE=https://api.yourdomain.com npm run deploy:cf
# PowerShell: $env:VITE_API_BASE="https://api.yourdomain.com"; npm run deploy:cf
```
`deploy:cf` runs `npm run build && wrangler deploy` (wrangler is a devDependency). The site is served at `https://openview.<your-subdomain>.workers.dev`; add a custom domain under Workers & Pages -> openview -> Settings -> Domains.

### 5b. Cloudflare Pages (Git integration, alternative)
1. Workers & Pages -> Create -> Pages -> Connect to Git -> select the repo.
2. Framework preset None; **Root directory** `apps/web`; **Build command** `npm run build`; **Output directory** `dist`.
3. Environment variable (Production and Preview): `VITE_API_BASE` = `https://api.yourdomain.com`.
4. Save and deploy (e.g. `https://openview.pages.dev`). `apps/web/public/_headers` is applied automatically. Pages does not read `wrangler.jsonc`, so for deep-link SPA fallback add `apps/web/public/_redirects` containing `/* /index.html 200` (not needed for 5a, where `not_found_handling` covers it).

## 6. Update CORS_ORIGINS
On the VM edit `~/OpenView/.env`:
```
CORS_ORIGINS=https://openview.<your-subdomain>.workers.dev,https://openview.pages.dev,https://your-custom-domain.com
```
(comma-separated, no trailing slashes; include `http://localhost:5173` if you also develop locally.) Then:
```bash
cd ~/OpenView/infra && docker compose up -d
```

## 7. Optional keys (all in `~/OpenView/.env`)
- `FINNHUB_API_KEY` for better quotes/news.
- `NTFY_TOPIC`, `DISCORD_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` for alert notifications.
- `SEC_USER_AGENT` should be `YourApp your@email` (SEC requires a contact).

Apply changes with `docker compose up -d` from `~/OpenView/infra` (env changes need recreate, which `up -d` does).

## 8. Updating
```bash
cd ~/OpenView && git pull --ff-only
cd infra && docker compose up -d --build
docker image prune -f
```
Pages (5b) redeploys on each push; for Workers (5a) re-run `npm run deploy:cf`.

## 9. Backups
The SQLite DB lives in the named volume `openview-data` (`/data/openview.db`).
```bash
cd ~/OpenView/infra
docker compose exec api python -c "import sqlite3,os; s=sqlite3.connect(os.environ['OPENVIEW_DB_PATH']); d=sqlite3.connect('/data/backup.db'); s.backup(d); d.close()"
docker compose cp api:/data/backup.db ~/openview-$(date +%F).db
```
This uses SQLite's online backup, safe under WAL. Copy the file off the VM (`scp`) occasionally. Restore: stop the stack, copy the file into the volume as `openview.db`, start again.

## 10. Troubleshooting
- **Tunnel shows Down / 502 or 1033** (Options B/C): for C run `docker compose logs cloudflared`. Check the token and the public hostname target: `api:8000` for the bundled container (C), `localhost:<port>` for host cloudflared (B).
- **`TUNNEL_TOKEN` error on compose up**: only the `tunnel` profile needs it; set it in `~/OpenView/.env` or omit `--profile tunnel`.
- **Port 8000 already in use / `bind: address already in use`**: set `OPENVIEW_HOST_PORT=<free port>` in `~/OpenView/.env` (the setup script does this automatically), then `docker compose up -d`; update your Caddy/cloudflared target to match.
- **Caddy 502**: `curl -s http://127.0.0.1:8000/api/health` on the VM; the api is loopback-only, so Caddy must run on the host (not in another container, where 127.0.0.1 is itself).
- **Browser CORS errors**: `CORS_ORIGINS` must exactly match the web origin (scheme + host, no slash); recreate the api container after editing.
- **Frontend calls the wrong host / 404 on /api**: `VITE_API_BASE` is baked in at build time; set it for the build (env var / Pages settings) and redeploy.
- **api unhealthy**: `docker compose logs api`; confirm `curl localhost` from inside: `docker compose exec api python -c "import urllib.request;print(urllib.request.urlopen('http://127.0.0.1:8000/api/health').read())"`.
- **Quotes missing / stale**: yfinance is rate limited upstream; the API serves stale cache with `"stale": true`.
- **WebSocket fails**: Cloudflare Tunnel supports WebSockets by default; ensure the web app uses `wss://api.yourdomain.com/ws` (derived from `VITE_API_BASE`).
- **Permission denied on docker**: log out and back in (docker group), or use `sudo docker`.
- **Build fails on ARM**: all current dependencies ship aarch64 wheels and the Dockerfile installs with `--only-binary=:all:` (no compiler in the image). If a new dependency has no aarch64 wheel, pin an older version that does or add `build-essential` to the builder stage.
