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
