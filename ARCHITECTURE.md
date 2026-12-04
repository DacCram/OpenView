# OpenView Architecture

Browser (CF Pages) --HTTPS--> Cloudflare Tunnel --> FastAPI (Oracle ARM64 Docker) --> yfinance / RSS / EDGAR / Finnhub(opt) ; SQLite WAL cache.
Frontend base URL: `VITE_API_BASE` (empty = same-origin / vite proxy). WS: `${base}/ws`.

## Caching (SQLite table `cache(key PK, value JSON, fetched_at, ttl)`) — stale-while-revalidate
quotes 20s (market hrs; 300s closed) · intraday bars 60s · daily bars 6h · fundamentals 24h · news 10m · screener snapshot 6h.
Fresh -> serve. Expired -> serve stale immediately with `stale:true` and refresh in background; no cache + upstream fail -> HTTP 503 `{error,detail}`.
`?refresh=1` forces refresh.

## SQLite tables
cache, watchlist(symbol PK, position), universe(symbol PK, name, sector, active), alerts(id, symbol, type, threshold, active, createdAt, lastTriggeredAt, cooldownSec),
alert_events(id, alertId, symbol, message, price, ts), presets(id, kind['screener'|'indicators'], name, json), prefs(key PK, json).

## API Contract (all GET unless noted; camelCase)
Types:
- Quote `{symbol,name,price,change,changePct,prevClose,open,high,low,volume,avgVolume30d,marketCap,pe,forwardPe,high52w,low52w,currency,marketState,extPrice?,extChangePct?,ts}`
- Candle `{t,o,h,l,c,v}` (t unix sec). Interval enum: `1m,5m,15m,1h,4h,1d,1w,1mo`.
- NewsItem `{id,title,url,source,publishedAt,summary?,symbols:string[],imageUrl?}`
- All list/obj responses may add `"stale":boolean`.

Endpoints:
- `GET /api/health` -> `{status:"ok",version,time,db:true,finnhub:bool,notifiers:string[]}`
- `GET /api/dashboard` -> `{indices:[{symbol,name,quote:Quote,spark:number[]}], hero:{...}, macro:{dxy,vix,btc:{quote,spark}}, yieldCurve:[{tenor:"3M"|"5Y"|"10Y"|"30Y",symbol,yield,change}], movers:{gainers:Quote[],losers:Quote[],active:Quote[]}, stale}` (indices: ^GSPC,^IXIC,^NDX,^FTSE,^N225,^GDAXI,^FCHI,^RUT; macro DX-Y.NYB,^VIX,BTC-USD; yields ^IRX,^FVX,^TNX,^TYX)
- `GET /api/quotes?symbols=A,B` -> `{quotes:Quote[]}`
- `GET /api/quote/{symbol}` -> Quote + `{description?,sector?,industry?}`
- `GET /api/candles/{symbol}?interval=1d&range=1y` -> `{symbol,interval,candles:Candle[],stale}` (range: 1d,5d,1mo,3mo,6mo,1y,2y,5y,max; 4h resampled from 1h; 1w/1mo native)
- `GET /api/search?q=` -> `{results:[{symbol,name,exchange,type}]}`
- `GET /api/news?scope=market|watchlist&symbol=` -> `{items:NewsItem[],stale}`
- `GET /api/watchlist` -> `{symbols:string[]}`; `PUT /api/watchlist` body `{symbols:string[]}` (ordered, replaces)
- `GET /api/screener` -> `{rows:[{symbol,name,sector,price,changePct,marketCap,pe,forwardPe,rsi14,sma50,sma200,priceVsSma50Pct,priceVsSma200Pct,relVolume,pctFrom52wHigh}],updatedAt,stale}`; `POST /api/screener/refresh` (kicks background rebuild, returns `{started:true}`); `GET/POST/DELETE /api/screener/universe` (POST `{symbol,sector?}`)
- `GET/POST /api/presets?kind=`; `DELETE /api/presets/{id}` (POST body `{kind,name,json}`)
- `GET /api/prefs/{key}`; `PUT /api/prefs/{key}` body `{json}`
- `GET /api/alerts` -> `{alerts:Alert[]}`; `POST /api/alerts` body `{symbol,type,threshold,cooldownSec?}`; `PATCH /api/alerts/{id}` `{active?,threshold?}`; `DELETE /api/alerts/{id}`; `GET /api/alerts/events?since=ts` -> `{events:[...]}`
  - type enum: `price_above, price_below, pct_move, rsi_overbought, rsi_oversold` (pct_move threshold = abs %; rsi default 70/30 if threshold null)
- `GET /api/fundamentals/{symbol}` -> `{symbol,source:"yfinance"|"edgar",metrics:{...}}`
- `WS /ws` : client sends `{op:"subscribe"|"unsubscribe",symbols:[...]}`; server pushes `{type:"tick",symbol,price,ts,volume?}` and `{type:"alert",event}`. Crypto (X-USD) via Binance stream proxy; US equities via Finnhub when key set; otherwise client polls.

## Background worker
Async loop: evaluate active alerts every 60s market hours / 300s off-hours; notify via ntfy/Discord/Telegram if configured; write alert_events; daily screener rebuild.

---
# v2 — Professional Terminal Overhaul (contracts; source of truth for v2 work)

## New/changed endpoints (camelCase, unix-second timestamps, `stale` on cached, errors `{error,detail}`)
- `GET /api/drawings/{symbol}` -> `{symbol, json: string|null, updatedAt: number|null}` (`json` = DrawingManager.exportJSON() string). `PUT /api/drawings/{symbol}` body `{json: string}` -> `{ok:true, updatedAt}` (reject >512KB with 413). `DELETE /api/drawings/{symbol}` -> `{ok:true}`. Table `drawings(symbol PK, json TEXT, updatedAt INT)`. Symbols upper-cased.
- `GET /api/profile/{symbol}` -> `{symbol,name,logo:string|null,sector,industry,exchange,country,weburl,currency,marketCap,ipo,description,source:"finnhub"|"yfinance"}`. Finnhub `/stock/profile2` when key set (cache 7d), else yfinance info fallback (logo null; frontend draws a monogram). Never 500 on missing: return minimal object with nulls.
- `GET /api/compare?symbols=SPY,QQQ&interval=1d&range=1y` -> `{interval,range,series:[{symbol,name,points:[{t,c}]}],stale}` (max 6 symbols; closes only; client rebases to %).
- `GET /api/predictions?category=all|macro|finance|crypto|tech|geopolitics&symbol=NVDA&limit=30` -> `{items:PredictionMarket[],updatedAt,stale}`. Sources: Polymarket Gamma + Kalshi public. Cache 2-5 min (SWR). One source failing must not fail the response.
  - `PredictionMarket {id:"pm:<id>"|"ka:<ticker>", source:"polymarket"|"kalshi", title, category, outcomes:[{label,probability}] (probability 0..1), yesProb:number|null, volume24h:number|null, liquidity:number|null, endDate:number|null, url, slug, tags:string[]}`
- `GET /api/predictions/{id}/history?window=1d|1w|1m|max` -> `{id,points:[{t,p}],stale}` (Polymarket CLOB `prices-history` on the Yes token; Kalshi: candlesticks best-effort, else empty `points`).
- `GET /api/bonds` -> `{asOf, curve:[{tenor,current,m1Ago,y1Ago,changeBps}], spreads:{s2s10:{bps,status},s3m10:{bps,status}}, rates:[{symbol,name,price,change,changePct}] (^IRX,^FVX,^TNX,^TYX), etfs:[{symbol,name,price,change,changePct,spark:number[]}] (TLT,IEF,SHY,HYG,LQD), macro:[same shape] (DX-Y.NYB,^VIX,GC=F,CL=F), stale}`.
  - tenors in order: 1M,3M,6M,1Y,2Y,5Y,10Y,20Y,30Y (percent yields, FRED DGS series: DGS1MO,DGS3MO,DGS6MO,DGS1,DGS2,DGS5,DGS10,DGS20,DGS30; `current` = latest valid FRED row, `m1Ago`/`y1Ago` = nearest on/before date; `changeBps` = vs previous valid row). `status`: bps<0 "Inverted", 0<=bps<25 "Flat", else "Normal". Yahoo intraday yields override `current` for 3M(^IRX),5Y(^FVX),10Y(^TNX),30Y(^TYX) when available.
- `GET /api/dashboard` unchanged (yieldCurve kept for back-compat). Dashboard card now uses `/api/bonds`.
- Finnhub (server-side only, key never reaches the client): `/ws` already proxies Finnhub trades for US equities when `FINNHUB_API_KEY` is set (free tier max 50 symbols: cap + LRU). `/api/health.finnhub` true when keyed. `/api/quote/{symbol}` unchanged.

## Frontend routes (v1 routes redirect)
`/` Dashboard · `/c` (-> last symbol, default AAPL) · `/c/:symbol` Chart · `/s` Screener · `/m` Macro, Bonds & Odds · `/a` Alerts. Redirects: `/charts`->`/c`, `/charts/:symbol`->`/c/:symbol`, `/screener`->`/s`, `/alerts`->`/a`. Unknown -> `/`.

## Frontend shared modules (created by orchestrator; workers import, don't redefine)
- `src/lib/apiV2.ts` types + fetch helpers for drawings/profile/compare/predictions/bonds.
- `src/lib/chartStore.ts` external store the Object Tree reads (indicators + drawings registered by the chart; actions are callbacks).
- `src/components/chart/drawings/index.ts` exports `useDrawings`, `DrawingToolbar`, owned by the drawings worker.

## Design tokens v2
canvas `#06080C`, panel `#0B0F17`, elevated popover `#111827`; glass border `rgba(255,255,255,.08)` + top specular `inset 0 1px 0 rgba(255,255,255,.06)`; gain `#00E676`, loss `#FF4D5E`, accent `#38E1FF`. Chart page: root `h-screen overflow-hidden`; app top bar 40px; chart toolbar 44px; left drawing toolbar 46px; right icon rail 44px; bottom range bar 32px.
