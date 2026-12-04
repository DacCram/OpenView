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

---
# v3 — Editorial & Design Overhaul (contracts)

## Themes (src/lib/theme.tsx is the contract; orchestrator-owned)
4 themes `obsidian` (default) / `paper` / `frost` / `terminal`, applied as CSS variables on `<html>` (+`data-theme`), persisted `localStorage['ov.theme']`. Tailwind colours: `canvas panel pop ink ink-2 ink-3 hover accent amber blue gain loss` = `rgb(var(--x)/<alpha-value>)`, `line`=`var(--line)`, `line-strong`; `white` is REMAPPED to the ink var so legacy `text-white/60 bg-white/5 border-white/10` flip with the theme. Charts: `useChartPalette()`; green/red are reserved for price/performance data only. No neon glows; hairline 1px borders; `tabular-nums` mono for all figures. Staleness: NO per-card "stale" badges; one quiet status dot + popover in the top bar (uses `lib/status.ts`).

## New/changed endpoints
- `GET /api/dossier/{symbol}` -> `Dossier` (see `src/lib/apiV2.ts` for exact TS types; all percents are percent numbers, margins/ROE/growth/dividend/short in %). Parts cached independently (SWR): stats 6h, performance+seasonals 6h (from daily closes ≥3y), technicals 15m, analyst 12h, news 10m, filings 12h. Any part failing => that field null/empty, never 500. Technicals computed server-side from daily bars: oscillators RSI(14), Stochastic %K(14,3), CCI(20), ADX(14), MACD(12,26,9), Momentum(10), Williams %R(14); MAs SMA/EMA 10,20,30,50,100,200; per-item Buy/Sell/Neutral; `summary`/`score` from the TradingView-style buy-minus-sell ratio (score ≥.5 Strong Buy, ≥.1 Buy, >-.1 Neutral, >-.5 Sell, else Strong Sell). Analyst: Yahoo `recommendationMean/targets/recommendations` + Finnhub `/stock/recommendation` when keyed. News: Finnhub `/company-news` (keyed) + Yahoo ticker news, dedup by URL/title, newest first, max 20. Filings: SEC EDGAR submissions (10-K/10-Q/8-K, latest 8) with direct URLs. `nextEarnings` from yfinance calendar.
- `GET /api/bonds/corporate` -> `CorporateBonds`. FRED ICE BofA (no key): IG `BAMLC0A0CMEY`/`BAMLC0A0CM`, AAA `BAMLC0A1CAAAEY`/`BAMLC0A1CAAA`, AA `BAMLC0A2CAAEY`/`BAMLC0A2CAA`, A `BAMLC0A3CAEY`/`BAMLC0A3CA`, BBB `BAMLC0A4CBBBEY`/`BAMLC0A4CBBB`, HY `BAMLH0A0HYM2EY`/`BAMLH0A0HYM2` (yield = effective yield %, oasBps = OAS% × 100, treasuryYield = yield − oas/100). IMPORTANT (learned in prod): FRED's edge tarpits custom/browser User-Agents from datacenter IPs — send NO custom UA with httpx (default UA works). `issuers[]` only from a real FINRA source if one works from the VM; otherwise empty and `sources[]` reports `blocked`/`error`. ETFs LQD, VCIT, HYG, JNK. Never fabricate bond prices. Cache 6h (FRED) / ETFs 60-300s.
- `GET /api/logo/{symbol}` -> `image/png` square opaque ~160px, `Cache-Control: public, max-age=604800`. Resolution: Finnhub profile logo → Yahoo → `nvstly/icons` (`ticker_icons/{SYM}.png`, `crypto_icons/{BASE}.png` for X-USD) → 404. Normalisation (Pillow): opaque images centre-cropped to square (full-bleed); images with transparency are trimmed to content bbox, padded ~16%, composited on a solid backing chosen by mark luminance (`#F4F5F7` for dark marks, `#161A22` for light marks). Disk cache in `<data dir>/logos/` + negative cache (24h). 
- Watchlists: `GET /api/watchlists` -> `{lists:[{id,name,symbols,position}]}`; `POST` `{name,symbols?}` -> list; `PATCH /api/watchlists/{id}` `{name?,symbols?,position?}`; `DELETE /api/watchlists/{id}` (cannot delete the last list). Seed once: `Core` (= existing watchlist), `AI & Semis`, `Macro & Rates`. Legacy `GET/PUT /api/watchlist` keeps working and maps to the FIRST list. Table `watchlists(id INTEGER PK, name, position, symbols JSON)`.
- `GET /api/events?symbols=A,B` -> `{earnings:[{symbol,name,date,time,epsEstimate}], macro:[{date,title,region,kind,source}], stale}`: earnings from yfinance calendar (per symbol, cached 12h, upcoming only, max 60 days); macro = curated, VERIFIED calendar for FOMC/CPI/NFP (US) and BoE MPC (UK) in `apps/api/openview/data/macro_calendar.json` with source URLs (only dates confirmed from official sources; omit unverifiable), upcoming 90 days.
- Freshness fix (`cache.swr`): expired short-TTL entries are refreshed INLINE (await up to ~4s) and only served `stale:true` if that refresh fails/times out. `stale` therefore means "upstream refresh failed", not "TTL elapsed". Quotes/dashboard/indices/movers/macro must come back fresh in normal operation.

## Frontend
- Right dock panels: `watchlist`, `dossier` (replaces fundamentals; full dossier), `news`, `odds`, `alerts`, `tree`. Dashboard: clicking a watchlist row selects the symbol and shows its Dossier in the dock (no navigation); on `/c/*` a row click navigates to `/c/<sym>`. Keyboard: `↑`/`↓` step through the active watchlist (dossier updates), when focus isn't in an input.
- `<TickerLogo symbol name size/>` (components/TickerLogo.tsx) is the ONLY way to render a company/issuer/crypto logo.
- Dual clock `LDN`/`NYC` + session dots in the top bar; theme switcher in the top bar; CompsModal opened via window event `ov:comps`.
- Cloudflare Pages: project `openview` (fallbacks `openview-hq`, `openview-app`), `public/_redirects` = `/* /index.html 200`, script `deploy:pages`.
