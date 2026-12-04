# OpenView

Self-hosted market dashboard. Works with zero API keys (yfinance, RSS, Binance WS, SEC EDGAR); keys in `.env` only upgrade data. Runs for $0/month: web on Cloudflare Pages, API on an Oracle Always Free ARM64 VM behind a Cloudflare Tunnel.

- `apps/web` React 19 + Vite + TypeScript + Tailwind
- `apps/api` Python 3.12 + FastAPI + SQLite
- `infra` Dockerfile, docker-compose, Oracle setup script
- API contract: [ARCHITECTURE.md](ARCHITECTURE.md). Deployment: [SETUP_AND_DEPLOY.md](SETUP_AND_DEPLOY.md)

## Local quickstart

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

Optional: copy `.env.example` to `.env` at the repo root and add keys. Tests: `pytest` in `apps/api`; `npm run typecheck` in `apps/web`.
