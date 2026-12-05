from __future__ import annotations

import asyncio
import importlib
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, WebSocket
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__, alerts, services
from .cache import UpstreamError
from .config import settings
from .db import get_db
from .routers import alerts as alerts_router, dossier as dossier_router, events as events_router, macro, market, screener, terminal, watchlist
from .ws import hub

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("openview")


@asynccontextmanager
async def lifespan(app: FastAPI):
    get_db()
    tasks: list[asyncio.Task] = []
    if not settings.disable_background:
        tasks = [asyncio.create_task(alerts.worker(hub)), asyncio.create_task(alerts.screener_worker()),
                 asyncio.create_task(services.warm_worker())]
    log.info("OpenView API %s started (notifiers=%s, finnhub=%s)", __version__, settings.notifiers, bool(settings.finnhub_api_key))
    yield
    for t in tasks:
        t.cancel()
    await hub.stop()


app = FastAPI(title="OpenView API", version=__version__, lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(UpstreamError)
async def upstream_handler(_: Request, exc: UpstreamError) -> JSONResponse:
    return JSONResponse({"error": "upstream_unavailable" if exc.status == 503 else "not_found", "detail": exc.detail}, status_code=exc.status)


@app.exception_handler(StarletteHTTPException)
async def http_handler(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    return JSONResponse({"error": "http_error", "detail": str(exc.detail)}, status_code=exc.status_code)


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    detail = "; ".join(f"{'.'.join(str(x) for x in e['loc'])}: {e['msg']}" for e in exc.errors())
    return JSONResponse({"error": "validation_error", "detail": detail}, status_code=422)


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error")
    return JSONResponse({"error": "internal_error", "detail": f"{type(exc).__name__}: {exc}"}, status_code=500)


for r in (market.router, watchlist.router, screener.router, alerts_router.router, macro.router, terminal.router,
          dossier_router.router, events_router.router):
    app.include_router(r, prefix="/api")

# Routers owned by the other v3 backend worker: registered when their modules exist.
# v4 routers (ribbon in market.py; polymarket/research/portfolio/screens/macro_fred owned by v4 backend workers)
for _name in ("watchlists", "bonds_corp", "logos", "polymarket", "research", "portfolio", "screens", "macro_fred"):
    try:
        _mod = importlib.import_module(f".routers.{_name}", __package__)
    except ImportError as _e:  # not written yet, or its own dependency is missing: never take the API down
        log.warning("optional router %s not loaded: %s", _name, _e)
        continue
    app.include_router(_mod.router, prefix="/api")


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket) -> None:
    await hub.handle(ws)
