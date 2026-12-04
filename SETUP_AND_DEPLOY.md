# OpenView: Setup and Deploy ($0/month)

Architecture: browser -> Cloudflare Pages (static web) -> `https://api.yourdomain.com` -> Cloudflare Tunnel -> `api` container on an Oracle Always Free ARM64 VM. The VM needs **no inbound ports**.

Prerequisites: a GitHub account with this repo pushed, a Cloudflare account, a domain managed in Cloudflare (needed for the tunnel hostname), an Oracle Cloud account.

## 1. Create the Oracle Always Free VM
1. Oracle Cloud Console -> Compute -> Instances -> Create instance.
2. Image: Canonical Ubuntu 24.04 (aarch64). Shape: Ampere `VM.Standard.A1.Flex`, 1 OCPU / 6 GB RAM is plenty (free tier allows up to 4 OCPU / 24 GB).
3. Networking: default VCN with a public subnet and public IPv4 (needed for SSH and outbound traffic only).
4. Add SSH keys: generate one (`ssh-keygen -t ed25519`) or upload your public key. Save the private key.
5. Create. If you get "Out of capacity", retry later or try another availability domain.
6. Do not open any ingress ports besides SSH (22). The tunnel is outbound-only.

## 2. SSH in
```bash
ssh -i ~/.ssh/<your-key> ubuntu@<VM_PUBLIC_IP>
```

## 3. Create the Cloudflare Tunnel (do this first, you need the token)
1. Cloudflare dashboard -> Zero Trust -> Networks -> Tunnels -> Create a tunnel -> Cloudflared.
2. Name it `openview`. On the install screen, ignore the install commands and copy only the **token** (the long string after `--token` / `TUNNEL_TOKEN`).
3. Public Hostname tab: subdomain `api`, your domain, Type `HTTP`, URL `api:8000`. (`api` is the compose service name; cloudflared runs in the same compose network.) Save.

## 4. Run the setup script on the VM
```bash
curl -fsSL https://raw.githubusercontent.com/<you>/OpenView/main/infra/oracle-setup.sh -o oracle-setup.sh
REPO_URL=https://github.com/<you>/OpenView.git TUNNEL_TOKEN=<token> bash oracle-setup.sh
```
(For a private repo, clone it yourself first using a deploy key or token, then run `bash OpenView/infra/oracle-setup.sh`.)

The script installs Docker + compose plugin, clones the repo to `~/OpenView`, creates `.env` from `.env.example`, writes `TUNNEL_TOKEN`, and runs `docker compose up -d --build`.

Verify:
```bash
cd ~/OpenView/infra && docker compose ps      # api should become "healthy"
curl https://api.yourdomain.com/api/health    # {"status":"ok",...}
```

## 5. Deploy the web app on Cloudflare Pages
1. Cloudflare dashboard -> Workers & Pages -> Create -> Pages -> Connect to Git -> select the repo.
2. Build settings: Framework preset None; **Root directory** `apps/web`; **Build command** `npm run build`; **Output directory** `dist`.
3. Environment variable (Production and Preview): `VITE_API_BASE` = `https://api.yourdomain.com` (no trailing slash).
4. Save and deploy. Note your URL, e.g. `https://openview.pages.dev`.
5. `apps/web/public/_headers` is picked up automatically (security headers, asset caching).

## 6. Update CORS_ORIGINS
On the VM edit `~/OpenView/.env`:
```
CORS_ORIGINS=https://openview.pages.dev,https://your-custom-domain.com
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
The web app redeploys automatically on each push to the connected branch.

## 9. Backups
The SQLite DB lives in the named volume `openview-data` (`/data/openview.db`).
```bash
cd ~/OpenView/infra
docker compose exec api python -c "import sqlite3,os; s=sqlite3.connect(os.environ['OPENVIEW_DB_PATH']); d=sqlite3.connect('/data/backup.db'); s.backup(d); d.close()"
docker compose cp api:/data/backup.db ~/openview-$(date +%F).db
```
This uses SQLite's online backup, safe under WAL. Copy the file off the VM (`scp`) occasionally. Restore: stop the stack, copy the file into the volume as `openview.db`, start again.

## 10. Troubleshooting
- **Tunnel shows Down / 502 or 1033**: `docker compose logs cloudflared`. Check the token and that the public hostname URL is exactly `http://api:8000` (not localhost).
- **`TUNNEL_TOKEN` error on compose up**: token missing from `~/OpenView/.env`.
- **Browser CORS errors**: `CORS_ORIGINS` must exactly match the Pages origin (scheme + host, no slash); recreate the api container after editing.
- **Frontend calls the wrong host / 404 on /api**: `VITE_API_BASE` is baked in at build time; fix it in Pages settings and redeploy.
- **api unhealthy**: `docker compose logs api`; confirm `curl localhost` from inside: `docker compose exec api python -c "import urllib.request;print(urllib.request.urlopen('http://127.0.0.1:8000/api/health').read())"`.
- **Quotes missing / stale**: yfinance is rate limited upstream; the API serves stale cache with `"stale": true`.
- **WebSocket fails**: Cloudflare Tunnel supports WebSockets by default; ensure the web app uses `wss://api.yourdomain.com/ws` (derived from `VITE_API_BASE`).
- **Permission denied on docker**: log out and back in (docker group), or use `sudo docker`.
- **Build fails on ARM**: ensure `apps/api/requirements.txt` pins versions with aarch64 wheels (the Dockerfile includes build-essential as a fallback).
