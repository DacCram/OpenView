# OpenView

Self-hosted market dashboard. Works with zero API keys (yfinance, RSS, Binance WS, SEC EDGAR); keys in `.env` only upgrade data. Runs for $0/month: web on Cloudflare Pages, API on an Oracle Always Free ARM64 VM behind a Cloudflare Tunnel.

- `apps/web` React 19 + Vite + TypeScript + Tailwind
- `apps/api` Python 3.12 + FastAPI + SQLite
- `infra` Dockerfile, docker-compose, Oracle setup script
- API contract: [ARCHITECTURE.md](ARCHITECTURE.md). Deployment: [SETUP_AND_DEPLOY.md](SETUP_AND_DEPLOY.md)

## Local quickstart

One command (Windows PowerShell): creates the venv, installs deps, copies `.env`, starts API :8000 + web :5173, waits for health, Ctrl+C stops both.

```powershell
powershell -ExecutionPolicy Bypass -File .\start-local.ps1
```

Or manually:

API (http://localhost:8000):

```bash
cd apps/api
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn openview.main:app --port 8000 --reload
```

Web (http://localhost:5173, proxies `/api` and `/ws` to :8000):

```bash
cd apps/web
npm i
npm run dev
```

Deploy: clone with `git clone https://github.com/DacCram/OpenView.git`; the API runs on an Oracle ARM64 VM via `infra/oracle-setup.sh` (loopback-only port, no 80/443) and the web app on Cloudflare Workers/Pages. See [SETUP_AND_DEPLOY.md](SETUP_AND_DEPLOY.md).

Optional: copy `.env.example` to `.env` at the repo root and add keys. Tests: `pip install -r requirements-dev.txt` then `python -m pytest -q` in `apps/api`; `npm test` and `npm run typecheck` in `apps/web`.
