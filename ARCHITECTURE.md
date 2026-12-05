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

---
# v4 — Reliability, Calm Home, Studio, Research, Portfolio (contracts; source of truth for v4 work)

## Design direction (frontend-design pass, applies to every v4 screen)
- **Subject:** a private market desk for one investor. Primary job of `/`: "what is the market doing and what do my names/odds say" in one calm glance.
- **Palette:** keep the 4 theme token sets (theme.tsx). No new hex in components. Accent only for focus/selection; green/red only for price/performance.
- **Type:** Inter (UI) + mono for tables/figures per CLAUDE.md. Scale (px): 11 / 12 / 13 / 15 / 20 / 28 / 44. Hero price = 44px Inter 600, `tabular-nums`, tracking -0.02em (NOT mono). Section titles 15px 600 sentence case. **Banned:** ALL-CAPS tracked eyebrows, `→` appended to links, `A · B · C` meta strings (use spacing/hairline separators), per-card stale chips, gradient fog, neon glow, pill clusters, identical card grids.
- **Layout:** left-aligned, content on canvas with 1px hairlines, panels only where grouping is real. Comfortable gutter 24px / compact 12px (density).
- **Signature moments (spend boldness here only):** (1) the Home hero: big price figure + edge-to-edge area chart sitting bare on the canvas (no card chrome); (2) the **GPU compute forward curve** card: "price of a GPU-hour" as a term structure. One orchestrated motion: hero price/figures crossfade (150ms) on instrument switch; all other motion is response to user action. Respect `prefers-reduced-motion`.
- **Copy:** plain verbs, sentence case. Buttons say what happens ("Add market", "Save screen", "Export CSV"). Empty states tell the user what to do. Errors say what failed and offer "Retry".

## Freshness metadata (MANDATORY on every quote/candle/dossier/research/bond/screener/macro/polymarket/portfolio response)
Top-level fields: `asOf: string` (ISO-8601 UTC of when the data was fetched upstream), `source: "finnhub"|"yahoo"|"stooq"|"fred"|"polymarket"|"binance"|"sec"|"mixed"`, `session: "pre"|"regular"|"after"|"closed"`, `stale: boolean`, `error?: string`. Build with `openview/freshness.py::meta(...)`. Quote objects also carry `source`, `session`, `asOf`. Existing `ts`/`updatedAt` unix fields stay.
Session rules (`openview/market.py::session_for(symbol)`): US (default) pre 04:00–09:30, regular 09:30–16:00, after 16:00–20:00 ET Mon–Fri else closed; `.L` London 08:00–16:30; `X-USD` crypto always `regular`; `=F` futures CME Globex Sun 18:00 – Fri 17:00 ET with daily 17:00–18:00 break -> `regular`/`closed`; other indices use their exchange local hours (^N225 Tokyo 09:00–15:30, ^GDAXI Xetra 09:00–17:30 CET).

## Provider router (`apps/api/openview/providers/market_router.py`) — reliability rules
- **Yahoo gate** (inside `providers/yahoo.call`, so every caller gets it): global async token bucket (~2 req/s, burst 4) + semaphore(4) + singleflight by call key + **429 circuit breaker** (on HTTP 429 / `YFRateLimitError`: open for 30s, doubling per consecutive trip up to 15 min; half-open single probe). While open, `call` raises `ProviderCooldown` immediately (no retries) and callers fall back / serve SQLite stale. Never pass a custom session/requests_cache to yfinance (let it use curl_cffi).
- **Quotes:** Yahoo batched v7 quote (≤50/call, coalesced) supplies the full Quote incl. `preMarketPrice/preMarketChangePct/postMarketPrice/postMarketChangePct`; Finnhub `/quote` (token bucket 55/min, US equities only, keyed) overlays price/change/high/low/open/prevClose and is the PRIMARY when Yahoo is cooling down or the Yahoo row is older than the Finnhub one; Finnhub WS last trade overlays `price` live. `source` = provider that supplied `price`.
- **Candles:** intraday Yahoo (`prepost=1` -> includePrePost, bars outside the regular session carry `ext:true`); daily/weekly/monthly Yahoo -> fallback **Stooq** CSV (`https://stooq.com/q/d/l/?s={sym}.us&i=d`; indices `^spx ^ndx ^dji`; resample w/mo) on 429/cooldown/empty; crypto `X-USD` -> **Binance** klines primary (api.binance.com, fallback data-api.binance.vision) then Yahoo.
- **Background warmer** (staggered + jitter, SQLite WAL): ribbon/indices/futures every 30s (60s off-hours), union of all watchlists + portfolio every 45s, screener universe quotes 10 min, screener fundamentals 24h (paced), polymarket compute/FOMC 3 min, FRED 6h.
- `/api/health` adds `providers:{yahoo:{state:"ok"|"cooldown",until:number|null,trips:int},finnhub:{state,keyed:bool,budgetPerMin:int},stooq:{state},binance:{state}}`.

## New / changed endpoints (camelCase; all add freshness metadata)
- Quote adds `session, source, asOf, preMarketPrice?, preMarketChangePct?, postMarketPrice?, postMarketChangePct?`.
- `GET /api/candles/{symbol}?interval&range&prepost=0|1` — range adds `ytd`; Candle may add `ext?:true`.
- `GET /api/ribbon` -> `{items:RibbonItem[], commodities:[{symbol,name,quote,spark}], ...meta}`; `RibbonItem {key,label,cash:{symbol,quote,spark:number[]},future:{symbol,quote,spark:number[]}|null}`. Items in order: spx(^GSPC/ES=F) "S&P 500", ndx(^NDX/NQ=F) "Nasdaq 100", dji(^DJI/YM=F) "Dow", rut(^RUT/RTY=F) "Russell 2000", ftse(^FTSE/null) "FTSE 100", n225(^N225/NIY=F) "Nikkei 225", dax(^GDAXI/null) "DAX", vix(^VIX/null) "VIX", btc(BTC-USD/BTC=F) "Bitcoin". Commodities: GC=F Gold, CL=F WTI crude, ZN=F 10Y note, DX-Y.NYB Dollar index. `spark` = intraday 5m closes of the latest session (prePost) when available, else last 30 daily closes.
- **Polymarket** (Gamma `https://gamma-api.polymarket.com`, CLOB `https://clob.polymarket.com`; cache 3 min SWR; probabilities 0..1):
  - `GET /api/polymarket/compute?chip=B300&month=2026-12` -> `{chip, month, title, slug, url, endDate, volume, volume24h, impliedPrice:number|null, impliedMedian:number|null, unit:"$/GPU-hr", ladder:[{strike, probAbove, change24h:number|null, volume24h:number|null}] (strike asc, probAbove forced monotone non-increasing), distribution:[{lo:number|null, hi:number|null, prob}], curve:[{month, impliedPrice, impliedMedian, slug}] (all months for this chip, asc), available:{[chip]:string[] months}, ...meta}`. Event slugs: `{chip}-average-rental-price-in-{monthname}-{yyyy}` for chips B300,B200,H200,H100 (discover via `/public-search?q=average rental price` + tag `compute`; cache 1h). Markets are "Above $X" binaries (Yes price = P(index > X)). impliedPrice = Σ bucket-midpoint × bucket mass (tails at strike ∓ half step); impliedMedian = linear interpolation where P(above)=0.5.
  - `GET /api/polymarket/fomc` -> `{title, slug, url, endDate, meetingDate, outcomes:[{key:"cut50"|"cut25"|"hold"|"hike25"|"hike50", label:"Cut 50+ bps"|"Cut 25 bps"|"No change"|"Hike 25 bps"|"Hike 50+ bps", probability, change24h, volume24h}], volume, volume24h, ...meta}` — the next not-yet-ended `fed-decision-in-*` event.
  - `GET /api/polymarket/search?q=` -> `{results:[{slug,title,url,endDate,volume,image}]}`.
  - `GET /api/polymarket/event?slug=|url=` -> `{slug,title,url,endDate,volume,volume24h,kind:"binary"|"multi",markets:[{id,label,probability,change24h,volume24h}], ...meta}` (url accepts any polymarket.com/event/... or /tech/compute/... link).
  - Pins (table `polymarket_pins`): `GET /api/polymarket/pins` -> `{pins:[{id,kind:"compute"|"fomc"|"event",ref:string|null,position,config:object}]}`; `POST {kind,ref?,config?}` -> pin; `PATCH /api/polymarket/pins/{id} {position?,config?}`; `DELETE /api/polymarket/pins/{id}`; `PUT /api/polymarket/pins/order {ids:number[]}`. Seeded once: compute `{chip:"B300",month:"2026-12"}`, fomc.
- **Research** (`/c/:symbol` bottom panel; parts fail independently -> null + `errors:{part:msg}`):
  - `GET /api/research/{symbol}` -> `{symbol,name,price,currency,sector, estimates:Estimates|null, targets:Targets|null, calendar:Calendar|null, snapshot:Snapshot|null, signals:Signal[], grades:Grades|null, errors:{[part]:string}, ...meta}`
    - `Estimates {annual:EstRow[], quarterly:EstRow[], revisions:[{period, up7d,up30d,down7d,down30d, trend:{current,d7,d30,d60,d90}}], surprises:[{period,date,epsActual,epsEstimate,surprisePct}] (oldest->newest, ≤8)}`; `EstRow {period:"0y"|"+1y"|"+2y"|"0q"|"+1q", label:"FY2026"|"Q1 FY27", endDate:string|null, revenue:{low,avg,high,yoyPct,analysts}|null, eps:{low,avg,high,yoyPct,analysts}|null, netIncome:number|null (eps.avg × shares, "implied"), forwardPe:number|null, forwardPs:number|null, peg:number|null}`. "+2y" ONLY if a real source returns it (never extrapolate).
    - `Targets {price, low, high, mean, median, analysts, upsidePct, rating:{strongBuy,buy,hold,sell,strongSell,mean:number|null,label:string|null}}`
    - `Calendar {earningsDate:number|null, earningsTime:"bmo"|"amc"|null, exDividendDate:number|null, dividendDate:number|null, dividendRate, dividendYieldPct, payoutRatioPct}`
    - `Snapshot {marketCap, beta, shortFloatPct, relVolume, atr14, atrPct, rsi14, sma20Pct, sma50Pct, sma200Pct, from52wHighPct, from52wLowPct, perf1w, perf1m, perf3m, perf6m, perfYtd, perf1y, avgVolume, sharesFloat, pe, forwardPe, peg, ps, pb, evEbitda, roePct, grossMarginPct, operatingMarginPct, netMarginPct, debtToEquity}` (nullable numbers)
    - `Signal {id:"golden_cross"|"death_cross"|"rsi_oversold"|"rsi_overbought"|"near_52w_high"|"near_52w_low"|"unusual_volume"|"above_sma200"|"below_sma200"|"macd_bull_cross"|"macd_bear_cross"|"gap_up"|"gap_down", label, tone:"bull"|"bear"|"neutral", detail}`
    - `Grades {sector, peers:int, overall, factors:[{key:"valuation"|"growth"|"profitability"|"momentum"|"revisions", grade:"A+".."F"|null, score:number|null (0..100 sector percentile), metrics:[{key,label,value,sectorMedian,better:"higher"|"lower",percentile}]}]}`. Percentile within sector peers of the screener universe (≥5 peers else whole universe, flagged by `peers`). Factor score = mean of available metric percentiles (lower-is-better flipped). Grade cut-offs: A+≥92 A≥85 A-≥78 B+≥70 B≥62 B-≥55 C+≥48 C≥40 C-≥33 D+≥26 D≥18 D-≥10 else F. Metrics: valuation forwardPe↓ peg↓ ps↓ evEbitda↓; growth revenueGrowthPct↑ earningsGrowthPct↑ fwdRevenueGrowthPct↑; profitability grossMarginPct↑ operatingMarginPct↑ netMarginPct↑ roePct↑; momentum perf3m↑ perf6m↑ perf1y↑ priceVsSma200Pct↑; revisions epsRev30dPct↑ netRevisions30d↑.
  - `GET /api/research/{symbol}/financials?freq=annual|quarterly` -> `{symbol,currency,freq,periods:string[] (ISO dates, newest first), income:Line[], balance:Line[], cashflow:Line[], ...meta}`; `Line {key,label,values:(number|null)[],yoy:(number|null)[] (percent), key:boolean?}`. Required keys: income totalRevenue,grossProfit,operatingIncome,netIncome,dilutedEps,ebitda; balance totalCash,totalDebt,totalAssets,totalLiabilities,stockholdersEquity; cashflow operatingCashFlow,capitalExpenditure,freeCashFlow,shareRepurchases,dividendsPaid.
  - `GET /api/research/{symbol}/ownership` -> `{insidersPct, institutionsPct, institutionsCount, topHolders:[{holder,shares,pctHeld,value,dateReported,changePct}] (≤10), insiderTx:[{name,title,date,type:"buy"|"sell"|"other",shares,price,value}] (≤40 newest), insiderSentiment:{buys,sells,netShares,netValue,windowDays:180}, ...meta}` — Finnhub `/stock/insider-transactions` (keyed) + yfinance `insider_transactions`/`institutional_holders`/`major_holders`.
  - `GET /api/dossier/{symbol}` unchanged + meta.
- **Screener v4**: `GET /api/screener` rows add `country, region:"US"|"UK"|"EU"|"Asia", exchange, currency, peg, ps, revenueGrowthPct, earningsGrowthPct, grossMarginPct, operatingMarginPct, netMarginPct, roePct, dividendYieldPct, perf1w, perf1m, perf3m, perf6m, perfYtd, perf1y, sma20, pctFrom52wLow, rangePos52w (0..100), beta, epsRev30dPct, spark:number[] (≤30 daily closes), grades:{valuation,growth,profitability,momentum,revisions,overall}|null, indices:("sp500"|"ndx"|"ftse")[]` + meta. Universe ≥120 (US mega/large caps across sectors, ~20 FTSE 100 `.L`, ~10 EU, ~10 Asia, major ETFs). `?symbols=A,B` adds on-demand symbols (computed + cached, not persisted).
  - `GET /api/heatmap?index=sp500|ndx|ftse|tracked&period=1d|1w|1m|ytd` -> `{index, period, tiles:[{symbol,name,sector,marketCap,changePct}], coverage:{tracked:int,note:string}, ...meta}` (from the screener snapshot; honest coverage note e.g. "Largest 60 S&P 500 constituents tracked").
  - Saved screens (table `saved_screens`): `GET /api/screens` -> `{screens:[{id,name,query,createdAt}]}` (query = URL query string of filters); `POST {name,query}`; `DELETE /api/screens/{id}`.
- **Portfolio** (table `portfolio`): `GET /api/portfolio?base=USD|GBP` -> `{base, holdings:Holding[], totals:{value,cost,unrealized,unrealizedPct,dayChange,dayChangePct,extChange:number|null}, allocation:{bySymbol:[{key,value,weightPct}],bySector:[...],byAccount:[...]}, best:Holding|null, worst:Holding|null, fx:{[pair]:number}, ...meta}`; `Holding {id,symbol,name,quantity,avgCost,currency,purchaseDate:string|null,account:string|null, price,extPrice:number|null, value,cost,unrealized,unrealizedPct,dayChange,dayChangePct,extChange:number|null,sector,weightPct, session}` (values in `base`; `.L` GBp quotes /100 -> GBP; FX via Yahoo `GBPUSD=X`). `POST /api/portfolio {symbol,quantity,avgCost,currency?,purchaseDate?,account?}`; `PATCH/DELETE /api/portfolio/{id}`; `GET /api/portfolio/export.csv` (text/csv; header `symbol,quantity,avgCost,currency,purchaseDate,account`); `POST /api/portfolio/import {csv,mode:"append"|"replace"}` -> `{imported,errors:[{line,detail}]}`; `GET /api/portfolio/performance?range=1m|3m|6m|ytd|1y&benchmarks=^GSPC,^FTSE` -> `{method:"current-holdings", points:[{t,pct}], benchmarks:[{symbol,name,points:[{t,pct}]}], ...meta}`.
- **Macro (FRED public CSV, no custom UA)**: `GET /api/macro` -> `{indicators:Indicator[], spreads:Spreads (range 1y), ...meta}`; `GET /api/macro/spreads?range=1y|5y|10y` -> `Spreads {series:[{key:"ig"|"hy",label,seriesId,points:[{t,bps}]}], stats:{ig:{current,avg,min,max,percentile},hy:{...}}}`; `Indicator {key:"cpi_yoy"|"core_cpi_yoy"|"unemployment"|"nfp"|"fed_funds"|"uk_bank_rate", label, unit:"%"|"k", value, prev, change, date, seriesId, series:[{t,v}] (≤36 monthly points)}` (CPIAUCSL/CPILFESL YoY computed, UNRATE, PAYEMS monthly change in thousands, FEDFUNDS, UK bank rate from a verified FRED series or BoE).
- **Events** `/api/events?symbols=` adds `dividends:[{symbol,name,exDate,payDate,amount}]`; macro kinds `fomc|boe|ecb|cpi|nfp` (ECB dates only if verified from ecb.europa.eu).

## SQLite (migration 4)
`portfolio(id INTEGER PK, symbol, quantity REAL, avgCost REAL, currency TEXT, purchaseDate TEXT, account TEXT, createdAt INT, updatedAt INT)`, `saved_screens(id INTEGER PK, name UNIQUE, query TEXT, createdAt INT)`, `polymarket_pins(id INTEGER PK, kind, ref TEXT, position INT, config TEXT JSON, createdAt INT)`. Existing: `drawings`, `watchlists`.

## Frontend v4 routes & shell
`/` Home · `/c/:symbol` Chart studio (`?panel=research` opens research) · `/s` Screener (filters in URL query) · `/p` Portfolio · `/m` Macro & bonds · `/a` Alerts · `/stock/:symbol` -> `/c/:symbol?panel=research`. Top nav: Home, Chart, Screener, Portfolio, Macro, Alerts; LDN/NYC clocks with session labels; density toggle; theme switcher; ⌘K search.
Global right **Sidebar** (watchlists + pinned + after-hours sub-line + sparklines + portfolio P&L summary) on every route (md+), drag-resizable (`ov.sidebar.width`), collapsible with `]` (`ov.sidebar.open`); mobile -> bottom sheet.
Shortcuts: `/` or ⌘/Ctrl+K search; `?` cheatsheet; `]` sidebar; Shift+D density; ↑/↓ scrub active watchlist; Esc closes modal / cancels tool. Chart only: `1`–`6` timeframes (1m,5m,15m,1H,1D,1W), Alt+T trendline, Alt+H horizontal, Alt+V vertical, Alt+F fib, Alt+L log, Alt+I indicators.

## Frontend shared modules (orchestrator-created; workers import, do not redefine)
- `src/lib/apiV4.ts` — v4 TS types + path helpers (mirror of this section).
- `src/lib/density.ts` — `useDensity()`/`toggleDensity()`; sets `html[data-density=comfortable|compact]`, key `ov.density`.
- `src/components/Splitter.tsx` — `useSplit(key, def, min, max)` + `<Splitter axis onDrag/>` pointer drag handle; persisted in localStorage.
- `src/components/TickerLink.tsx` — the ONLY way to render a clickable ticker/company: primary click -> `/c/:symbol`; optional peek button dispatches `ov:peek` (Peek popover rendered by the shell).
- `src/components/Freshness.tsx` — `<Freshness meta onRetry?/>`: quiet "Finnhub 14:02:31" line / error + Retry.
- `src/components/research/ResearchPanel.tsx` — `<ResearchPanel symbol/>` (owned by the research worker; the chart embeds it).
- `src/pages/Portfolio.tsx` — owned by the screener/portfolio worker.
