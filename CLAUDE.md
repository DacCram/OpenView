# OpenView — conventions (all agents read this)

Self-hosted market dashboard. $0/month: web on Cloudflare Pages, API on Oracle Always Free ARM64 Docker behind Cloudflare Tunnel.
Must work with ZERO API keys (yfinance + RSS + Binance WS + SEC EDGAR). Keys in `.env` only upgrade.

## Layout
- `apps/web` React 19 + Vite + TS (strict) + Tailwind. Scripts: `dev`, `build`, `typecheck`. Dev proxy `/api` and `/ws` -> `http://localhost:8000`.
- `apps/api` Python 3.12 + FastAPI + SQLite(WAL) + uvicorn. Package `openview`, entry `openview.main:app`. Tests in `apps/api/tests` (pytest; dev deps in `requirements-dev.txt`).
- `infra/` Dockerfile (ARM64), docker-compose.yml, cloudflared example, oracle-setup.sh. `SETUP_AND_DEPLOY.md` at root.
- API contract: `ARCHITECTURE.md` section "API Contract". It is the source of truth; do not deviate without telling the orchestrator.

## Rules
- Never crash the UI on upstream failure: serve stale cache with `"stale": true`, else a typed error `{error, detail}`.
- All endpoints under `/api`. JSON, camelCase keys. Timestamps = unix seconds (int). Prices = float.
- Backend: type hints, async where I/O, yfinance calls run via `asyncio.to_thread` behind a semaphore (max 4) with retry/backoff.
- Frontend: no UI libs beyond React, react-router-dom, lightweight-charts v5. Indicators are pure TS in `src/lib/indicators/` with unit-testable functions.
- Do not commit secrets, node_modules, db files.

## Design tokens (Liquid Glass)
- bg `#07090D`→`#0C1018`; top ambient radial glow (cyan/emerald on green day, copper/amber on red day, slow shift).
- glass: `background: rgba(18,24,34,.55); backdrop-filter: blur(22px) saturate(160%); border:1px solid rgba(255,255,255,.10); box-shadow: inset 0 1px 0 rgba(255,255,255,.08)`.
- radii: cards 24–28px, controls `rounded-full`, avatars circular monograms.
- gain `#00E676`, loss `#FF4D5E`, accent cyan `#38E1FF`. Font Inter (UI), prices/deltas/volumes `font-variant-numeric: tabular-nums` + mono.
- Desktop multi-panel; mobile collapses right rail into a bottom sheet/tab.

## v2 additions
- Read `ARCHITECTURE.md` "v2" section: new endpoints, routes, shared modules. Short routes: `/c/:symbol`, `/s`, `/m`, `/a` (old routes redirect).
- **Secrets:** `FINNHUB_API_KEY` lives only in gitignored `.env` (local) and `infra/.env` (VM). NEVER print it, put it in `VITE_*`, tests, fixtures, docs or commits. Load it only through `config.settings`.
- Drawings: `lightweight-charts-drawing` `DrawingManager` (see its `skills/` and `dist/index.d.ts`). Persist `exportJSON()` per symbol in localStorage (`ov.drawings.<SYMBOL>`) and `PUT /api/drawings/{symbol}` (debounced).
- Chart page is full-viewport (`h-screen overflow-hidden`); no outer gutters.

## v3 additions
- Read ARCHITECTURE.md "v3". Theme tokens via Tailwind semantic classes (`bg-panel text-ink text-ink-2 border-line text-gain text-loss`); never hard-code hex for chrome. Charts take colours from `useChartPalette()`.
- Anti-"vibecode" rules: no per-card `stale` chips, no neon glow/gradient fog, no pill clusters; 1px hairlines, whitespace, type hierarchy, `tabular-nums` figures; green/red only for price/performance.
- Logos only through `<TickerLogo/>`; honest data only (never fabricate bond prices, dates or ratings).
