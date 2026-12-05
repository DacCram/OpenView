"""Seed screener universe (v4): (symbol, name, sector) + static region/country/index metadata.

`SEED` keeps the original 3-tuple shape (db seeding, old tests). Region / country / index membership live in the
side tables below because the `universe` SQLite table only stores (symbol, name, sector, active); user-added symbols
fall back to suffix-based inference (`meta_for`).
"""
from __future__ import annotations

from typing import Any

# ------------------------------------------------------------------ names + sectors
_US: list[tuple[str, str, str]] = [
    # Tech / AI
    ("AAPL", "Apple", "Tech/AI"), ("MSFT", "Microsoft", "Tech/AI"), ("GOOGL", "Alphabet", "Tech/AI"),
    ("AMZN", "Amazon", "Tech/AI"), ("META", "Meta Platforms", "Tech/AI"), ("TSLA", "Tesla", "Tech/AI"),
    ("PLTR", "Palantir", "Tech/AI"), ("ORCL", "Oracle", "Tech/AI"), ("CRM", "Salesforce", "Tech/AI"),
    ("ADBE", "Adobe", "Tech/AI"), ("NOW", "ServiceNow", "Tech/AI"), ("SNOW", "Snowflake", "Tech/AI"),
    ("NFLX", "Netflix", "Tech/AI"), ("SMCI", "Super Micro Computer", "Tech/AI"), ("IBM", "IBM", "Tech/AI"),
    ("QQQ", "Invesco QQQ", "ETF"),
    ("CSCO", "Cisco", "Tech/AI"), ("INTU", "Intuit", "Tech/AI"), ("PANW", "Palo Alto Networks", "Tech/AI"),
    ("CRWD", "CrowdStrike", "Tech/AI"), ("ACN", "Accenture", "Tech/AI"), ("DDOG", "Datadog", "Tech/AI"),
    ("WDAY", "Workday", "Tech/AI"), ("ADSK", "Autodesk", "Tech/AI"), ("FTNT", "Fortinet", "Tech/AI"),
    ("SNPS", "Synopsys", "Tech/AI"), ("CDNS", "Cadence Design", "Tech/AI"), ("ANET", "Arista Networks", "Tech/AI"),
    ("APP", "AppLovin", "Tech/AI"), ("DELL", "Dell Technologies", "Tech/AI"),
    # Semis
    ("NVDA", "NVIDIA", "Semis"), ("AMD", "Advanced Micro Devices", "Semis"), ("TSM", "TSMC", "Semis"),
    ("AVGO", "Broadcom", "Semis"), ("INTC", "Intel", "Semis"), ("MU", "Micron", "Semis"),
    ("QCOM", "Qualcomm", "Semis"), ("ASML", "ASML", "Semis"), ("AMAT", "Applied Materials", "Semis"),
    ("LRCX", "Lam Research", "Semis"), ("ARM", "Arm Holdings", "Semis"), ("TXN", "Texas Instruments", "Semis"),
    ("MRVL", "Marvell", "Semis"), ("SMH", "VanEck Semiconductor ETF", "ETF"),
    ("KLAC", "KLA", "Semis"), ("ADI", "Analog Devices", "Semis"), ("NXPI", "NXP Semiconductors", "Semis"),
    ("MCHP", "Microchip Technology", "Semis"), ("ON", "ON Semiconductor", "Semis"),
    # Communication
    ("DIS", "Walt Disney", "Communication"), ("CMCSA", "Comcast", "Communication"), ("T", "AT&T", "Communication"),
    ("VZ", "Verizon", "Communication"), ("TMUS", "T-Mobile US", "Communication"),
    ("WBD", "Warner Bros. Discovery", "Communication"), ("EA", "Electronic Arts", "Communication"),
    ("CHTR", "Charter Communications", "Communication"), ("SPOT", "Spotify", "Communication"),
    # Consumer discretionary
    ("HD", "Home Depot", "Consumer Discretionary"), ("LOW", "Lowe's", "Consumer Discretionary"),
    ("MCD", "McDonald's", "Consumer Discretionary"), ("NKE", "Nike", "Consumer Discretionary"),
    ("SBUX", "Starbucks", "Consumer Discretionary"), ("BKNG", "Booking Holdings", "Consumer Discretionary"),
    ("TJX", "TJX Companies", "Consumer Discretionary"), ("ABNB", "Airbnb", "Consumer Discretionary"),
    ("MAR", "Marriott", "Consumer Discretionary"), ("GM", "General Motors", "Consumer Discretionary"),
    ("F", "Ford", "Consumer Discretionary"), ("CMG", "Chipotle", "Consumer Discretionary"),
    ("ORLY", "O'Reilly Automotive", "Consumer Discretionary"), ("LULU", "Lululemon", "Consumer Discretionary"),
    ("RCL", "Royal Caribbean", "Consumer Discretionary"),
    # Consumer staples
    ("KO", "Coca-Cola", "Consumer Staples"), ("PEP", "PepsiCo", "Consumer Staples"),
    ("PG", "Procter & Gamble", "Consumer Staples"), ("WMT", "Walmart", "Consumer Staples"),
    ("COST", "Costco", "Consumer Staples"), ("PM", "Philip Morris", "Consumer Staples"),
    ("MDLZ", "Mondelez", "Consumer Staples"), ("MO", "Altria", "Consumer Staples"),
    ("CL", "Colgate-Palmolive", "Consumer Staples"), ("KDP", "Keurig Dr Pepper", "Consumer Staples"),
    ("TGT", "Target", "Consumer Staples"),
    # Health care
    ("LLY", "Eli Lilly", "Health Care"), ("UNH", "UnitedHealth", "Health Care"), ("JNJ", "Johnson & Johnson", "Health Care"),
    ("ABBV", "AbbVie", "Health Care"), ("MRK", "Merck", "Health Care"), ("PFE", "Pfizer", "Health Care"),
    ("TMO", "Thermo Fisher", "Health Care"), ("ABT", "Abbott Laboratories", "Health Care"),
    ("DHR", "Danaher", "Health Care"), ("AMGN", "Amgen", "Health Care"), ("GILD", "Gilead Sciences", "Health Care"),
    ("ISRG", "Intuitive Surgical", "Health Care"), ("VRTX", "Vertex Pharmaceuticals", "Health Care"),
    ("REGN", "Regeneron", "Health Care"), ("BMY", "Bristol-Myers Squibb", "Health Care"),
    ("CVS", "CVS Health", "Health Care"), ("MDT", "Medtronic", "Health Care"), ("ELV", "Elevance Health", "Health Care"),
    # Defense
    ("LMT", "Lockheed Martin", "Defense"), ("RTX", "RTX", "Defense"), ("NOC", "Northrop Grumman", "Defense"),
    ("GD", "General Dynamics", "Defense"), ("BA", "Boeing", "Defense"), ("LHX", "L3Harris", "Defense"),
    ("HII", "Huntington Ingalls", "Defense"), ("KTOS", "Kratos Defense", "Defense"),
    ("RKLB", "Rocket Lab", "Defense"), ("ITA", "iShares US Aerospace & Defense", "ETF"),
    # Industrials
    ("GE", "GE Aerospace", "Industrials"), ("CAT", "Caterpillar", "Industrials"), ("DE", "Deere", "Industrials"),
    ("HON", "Honeywell", "Industrials"), ("UNP", "Union Pacific", "Industrials"), ("UPS", "UPS", "Industrials"),
    ("ETN", "Eaton", "Industrials"), ("WM", "Waste Management", "Industrials"), ("FDX", "FedEx", "Industrials"),
    ("CSX", "CSX", "Industrials"), ("PCAR", "PACCAR", "Industrials"), ("ADP", "Automatic Data Processing", "Industrials"),
    ("UBER", "Uber", "Industrials"),
    # Energy
    ("XOM", "Exxon Mobil", "Energy"), ("CVX", "Chevron", "Energy"), ("COP", "ConocoPhillips", "Energy"),
    ("OXY", "Occidental", "Energy"), ("SLB", "Schlumberger", "Energy"), ("EOG", "EOG Resources", "Energy"),
    ("MPC", "Marathon Petroleum", "Energy"), ("PSX", "Phillips 66", "Energy"), ("KMI", "Kinder Morgan", "Energy"),
    ("HAL", "Halliburton", "Energy"),
    ("ENPH", "Enphase", "Energy"), ("FSLR", "First Solar", "Energy"), ("XLE", "Energy Select SPDR", "ETF"),
    # Utilities
    ("NEE", "NextEra Energy", "Utilities"), ("DUK", "Duke Energy", "Utilities"), ("SO", "Southern Company", "Utilities"),
    ("D", "Dominion Energy", "Utilities"), ("AEP", "American Electric Power", "Utilities"),
    ("EXC", "Exelon", "Utilities"), ("XEL", "Xcel Energy", "Utilities"), ("SRE", "Sempra", "Utilities"),
    ("CEG", "Constellation Energy", "Utilities"),
    # Financials
    ("JPM", "JPMorgan Chase", "Financials"), ("BAC", "Bank of America", "Financials"),
    ("GS", "Goldman Sachs", "Financials"), ("MS", "Morgan Stanley", "Financials"),
    ("WFC", "Wells Fargo", "Financials"), ("C", "Citigroup", "Financials"), ("V", "Visa", "Financials"),
    ("MA", "Mastercard", "Financials"), ("BRK-B", "Berkshire Hathaway", "Financials"),
    ("BLK", "BlackRock", "Financials"), ("SCHW", "Charles Schwab", "Financials"), ("XLF", "Financial Select SPDR", "ETF"),
    ("AXP", "American Express", "Financials"), ("SPGI", "S&P Global", "Financials"), ("PGR", "Progressive", "Financials"),
    ("CB", "Chubb", "Financials"), ("BX", "Blackstone", "Financials"), ("KKR", "KKR", "Financials"),
    ("CME", "CME Group", "Financials"), ("ICE", "Intercontinental Exchange", "Financials"),
    ("PYPL", "PayPal", "Financials"), ("USB", "U.S. Bancorp", "Financials"),
    # Materials
    ("LIN", "Linde", "Materials"), ("SHW", "Sherwin-Williams", "Materials"), ("APD", "Air Products", "Materials"),
    ("FCX", "Freeport-McMoRan", "Materials"), ("NEM", "Newmont", "Materials"), ("NUE", "Nucor", "Materials"),
    ("DOW", "Dow", "Materials"),
    # Real estate
    ("PLD", "Prologis", "Real Estate"), ("AMT", "American Tower", "Real Estate"), ("EQIX", "Equinix", "Real Estate"),
    ("O", "Realty Income", "Real Estate"), ("SPG", "Simon Property", "Real Estate"),
    ("PSA", "Public Storage", "Real Estate"), ("WELL", "Welltower", "Real Estate"),
    # Crypto proxies
    ("COIN", "Coinbase", "Crypto"), ("MSTR", "Strategy (MicroStrategy)", "Crypto"), ("HOOD", "Robinhood", "Crypto"),
    ("MARA", "MARA Holdings", "Crypto"), ("RIOT", "Riot Platforms", "Crypto"), ("CLSK", "CleanSpark", "Crypto"),
    ("IBIT", "iShares Bitcoin Trust", "Crypto"), ("ETHA", "iShares Ethereum Trust", "Crypto"),
    ("BTC-USD", "Bitcoin", "Crypto"), ("ETH-USD", "Ethereum", "Crypto"),
]

_UK: list[tuple[str, str, str]] = [  # FTSE 100 (Yahoo `.L` tickers; prices quoted in GBp)
    ("SHEL.L", "Shell", "Energy"), ("AZN.L", "AstraZeneca", "Health Care"), ("HSBA.L", "HSBC", "Financials"),
    ("ULVR.L", "Unilever", "Consumer Staples"), ("BP.L", "BP", "Energy"), ("GSK.L", "GSK", "Health Care"),
    ("RIO.L", "Rio Tinto", "Materials"), ("REL.L", "RELX", "Industrials"), ("LSEG.L", "London Stock Exchange Group", "Financials"),
    ("DGE.L", "Diageo", "Consumer Staples"), ("BATS.L", "British American Tobacco", "Consumer Staples"),
    ("BARC.L", "Barclays", "Financials"), ("LLOY.L", "Lloyds Banking Group", "Financials"),
    ("NG.L", "National Grid", "Utilities"), ("RR.L", "Rolls-Royce", "Industrials"), ("BA.L", "BAE Systems", "Defense"),
    ("VOD.L", "Vodafone", "Communication"), ("TSCO.L", "Tesco", "Consumer Staples"), ("PRU.L", "Prudential", "Financials"),
    ("AAL.L", "Anglo American", "Materials"),
]

_EU: list[tuple[str, str, str]] = [
    ("MC.PA", "LVMH", "Consumer Discretionary"), ("SAP", "SAP", "Tech/AI"), ("NVO", "Novo Nordisk", "Health Care"),
    ("SIE.DE", "Siemens", "Industrials"), ("TTE", "TotalEnergies", "Energy"), ("AIR.PA", "Airbus", "Industrials"),
    ("OR.PA", "L'Oreal", "Consumer Staples"), ("ALV.DE", "Allianz", "Financials"), ("SAN", "Banco Santander", "Financials"),
]  # ASML (Semis) already seeded above as an EU name

_ASIA: list[tuple[str, str, str]] = [
    ("7203.T", "Toyota Motor", "Consumer Discretionary"), ("SONY", "Sony Group", "Consumer Discretionary"),
    ("BABA", "Alibaba", "Consumer Discretionary"), ("005930.KS", "Samsung Electronics", "Semis"),
    ("INFY", "Infosys", "Tech/AI"), ("HDB", "HDFC Bank", "Financials"), ("6758.T", "Sony Group (Tokyo)", "Consumer Discretionary"),
    ("BIDU", "Baidu", "Communication"), ("9984.T", "SoftBank Group", "Communication"),
]

_ETFS: list[tuple[str, str, str]] = [
    ("SPY", "SPDR S&P 500", "ETF"), ("IWM", "iShares Russell 2000", "ETF"), ("DIA", "SPDR Dow Jones", "ETF"),
    ("GLD", "SPDR Gold", "ETF"), ("TLT", "iShares 20+ Yr Treasury", "ETF"), ("EWJ", "iShares MSCI Japan", "ETF"),
    ("EFA", "iShares MSCI EAFE", "ETF"),
    ("SOXX", "iShares Semiconductor ETF", "ETF"), ("XLK", "Technology Select SPDR", "ETF"),
    ("XLV", "Health Care Select SPDR", "ETF"), ("XLI", "Industrial Select SPDR", "ETF"),
    ("XLY", "Consumer Discretionary Select SPDR", "ETF"), ("XLP", "Consumer Staples Select SPDR", "ETF"),
    ("XLU", "Utilities Select SPDR", "ETF"), ("XLB", "Materials Select SPDR", "ETF"),
    ("XLRE", "Real Estate Select SPDR", "ETF"), ("XLC", "Communication Select SPDR", "ETF"),
    ("HYG", "iShares High Yield Corporate Bond", "ETF"), ("LQD", "iShares Investment Grade Corporate Bond", "ETF"),
    ("EEM", "iShares MSCI Emerging Markets", "ETF"), ("VGK", "Vanguard FTSE Europe", "ETF"),
    ("EWU", "iShares MSCI United Kingdom", "ETF"),
]


def _dedupe(rows: list[tuple[str, str, str]]) -> list[tuple[str, str, str]]:
    seen: set[str] = set()
    out = []
    for r in rows:
        if r[0] not in seen:
            seen.add(r[0])
            out.append(r)
    return out


SEED: list[tuple[str, str, str]] = _dedupe(_US + _UK + _EU + _ASIA + _ETFS)

# ------------------------------------------------------------------ index membership
SP500: frozenset[str] = frozenset("""
AAPL MSFT GOOGL AMZN META TSLA PLTR ORCL CRM ADBE NOW NFLX SMCI IBM CSCO INTU PANW CRWD ACN DDOG WDAY ADSK FTNT SNPS CDNS
ANET APP DELL NVDA AMD AVGO INTC MU QCOM AMAT LRCX TXN KLAC ADI NXPI MCHP ON MRVL
DIS CMCSA T VZ TMUS WBD EA CHTR HD LOW MCD NKE SBUX BKNG TJX ABNB MAR GM F CMG ORLY LULU RCL
KO PEP PG WMT COST PM MDLZ MO CL KDP TGT LLY UNH JNJ ABBV MRK PFE TMO ABT DHR AMGN GILD ISRG VRTX REGN BMY CVS MDT ELV
LMT RTX NOC GD BA LHX HII GE CAT DE HON UNP UPS ETN WM FDX CSX PCAR ADP UBER
XOM CVX COP OXY SLB EOG MPC PSX KMI HAL ENPH FSLR NEE DUK SO D AEP EXC XEL SRE CEG
JPM BAC GS MS WFC C V MA BRK-B BLK SCHW AXP SPGI PGR CB BX KKR CME ICE PYPL USB
LIN SHW APD FCX NEM NUE DOW PLD AMT EQIX O SPG PSA WELL COIN HOOD
""".split())

NDX: frozenset[str] = frozenset("""
AAPL MSFT GOOGL AMZN META TSLA PLTR ADBE NFLX CSCO INTU PANW CRWD DDOG WDAY ADSK FTNT SNPS CDNS APP
NVDA AMD AVGO INTC MU QCOM AMAT LRCX TXN KLAC ADI NXPI MCHP ON MRVL ASML
CMCSA TMUS WBD EA CHTR VZ BKNG ABNB MAR SBUX CMG ORLY LULU
PEP COST MDLZ KDP AMGN GILD ISRG VRTX REGN
HON CSX PCAR ADP AEP EXC XEL CEG LIN PYPL CME MSTR
""".split())

FTSE: frozenset[str] = frozenset(s for s, _, _ in _UK)

INDEX_LABELS = {"sp500": "S&P 500", "ndx": "Nasdaq 100", "ftse": "FTSE 100"}
INDEX_SIZES = {"sp500": 503, "ndx": 100, "ftse": 100}  # constituent counts (S&P 500 has 503 tickers for 500 companies)

# ------------------------------------------------------------------ region / country / exchange
_SUFFIX: dict[str, tuple[str, str, str, str]] = {  # suffix -> (region, country, exchange, currency)
    ".L": ("UK", "United Kingdom", "LSE", "GBp"),
    ".AS": ("EU", "Netherlands", "Euronext Amsterdam", "EUR"),
    ".PA": ("EU", "France", "Euronext Paris", "EUR"),
    ".DE": ("EU", "Germany", "XETRA", "EUR"),
    ".CO": ("EU", "Denmark", "Nasdaq Copenhagen", "DKK"),
    ".MC": ("EU", "Spain", "Bolsa de Madrid", "EUR"),
    ".MI": ("EU", "Italy", "Borsa Italiana", "EUR"),
    ".T": ("Asia", "Japan", "Tokyo", "JPY"),
    ".HK": ("Asia", "Hong Kong", "HKEX", "HKD"),
    ".KS": ("Asia", "South Korea", "KRX", "KRW"),
    ".NS": ("Asia", "India", "NSE", "INR"),
}
# US-listed ADRs / foreign names: symbol -> (region, country)
_FOREIGN: dict[str, tuple[str, str]] = {
    "ASML": ("EU", "Netherlands"), "SAP": ("EU", "Germany"), "TTE": ("EU", "France"), "SAN": ("EU", "Spain"),
    "NVO": ("EU", "Denmark"), "SPOT": ("EU", "Luxembourg"),
    "TSM": ("Asia", "Taiwan"), "SONY": ("Asia", "Japan"), "BABA": ("Asia", "China"), "BIDU": ("Asia", "China"),
    "INFY": ("Asia", "India"), "HDB": ("Asia", "India"), "ARM": ("UK", "United Kingdom"),
}
# ETF / crypto: region by exposure (None = global / not applicable); country is always None
_ETF_REGION: dict[str, str | None] = {"EWJ": "Asia", "EWU": "UK", "VGK": "EU", "EFA": None, "EEM": None}


def meta_for(symbol: str, sector: str | None = None) -> dict[str, Any]:
    """Static {country, region, exchange, currency, indices} for a symbol (suffix/table inference; US by default)."""
    s = symbol.upper()
    indices = [t for t, members in (("sp500", SP500), ("ndx", NDX), ("ftse", FTSE)) if s in members]
    if s.endswith("-USD"):
        return {"country": None, "region": None, "exchange": None, "currency": "USD", "indices": indices}
    if sector == "ETF" or s in _ETF_REGION:
        return {"country": None, "region": _ETF_REGION[s] if s in _ETF_REGION else "US", "exchange": None,
                "currency": "USD", "indices": indices}
    for suf, (region, country, exch, cur) in _SUFFIX.items():
        if s.endswith(suf):
            return {"country": country, "region": region, "exchange": exch, "currency": cur, "indices": indices}
    if s in _FOREIGN:
        region, country = _FOREIGN[s]
        return {"country": country, "region": region, "exchange": None, "currency": "USD", "indices": indices}
    return {"country": "United States", "region": "US", "exchange": None, "currency": "USD", "indices": indices}


def index_members(tag: str) -> frozenset[str]:
    return {"sp500": SP500, "ndx": NDX, "ftse": FTSE}.get(tag, frozenset())


_YAHOO_SECTORS = {
    "Technology": "Tech/AI", "Communication Services": "Communication", "Consumer Cyclical": "Consumer Discretionary",
    "Consumer Defensive": "Consumer Staples", "Healthcare": "Health Care", "Financial Services": "Financials", "Energy": "Energy",
    "Industrials": "Industrials", "Basic Materials": "Materials", "Utilities": "Utilities", "Real Estate": "Real Estate",
}


def map_yahoo_sector(sector: str | None, industry: str | None = None) -> str | None:
    """Yahoo sector/industry -> the universe's sector vocabulary (so symbols outside the universe grade against real peers)."""
    if not sector:
        return None
    ind = (industry or "").lower()
    if sector == "Technology" and "semiconductor" in ind:
        return "Semis"
    if sector == "Industrials" and "aerospace" in ind and "defense" in ind:
        return "Defense"
    return _YAHOO_SECTORS.get(sector, sector)
