"""Seed screener universe: (symbol, name, sector)."""
from __future__ import annotations

SEED: list[tuple[str, str, str]] = [
    # Tech / AI
    ("AAPL", "Apple", "Tech/AI"), ("MSFT", "Microsoft", "Tech/AI"), ("GOOGL", "Alphabet", "Tech/AI"),
    ("AMZN", "Amazon", "Tech/AI"), ("META", "Meta Platforms", "Tech/AI"), ("TSLA", "Tesla", "Tech/AI"),
    ("PLTR", "Palantir", "Tech/AI"), ("ORCL", "Oracle", "Tech/AI"), ("CRM", "Salesforce", "Tech/AI"),
    ("ADBE", "Adobe", "Tech/AI"), ("NOW", "ServiceNow", "Tech/AI"), ("SNOW", "Snowflake", "Tech/AI"),
    ("NFLX", "Netflix", "Tech/AI"), ("SMCI", "Super Micro Computer", "Tech/AI"), ("IBM", "IBM", "Tech/AI"),
    ("QQQ", "Invesco QQQ", "ETF"),
    # Semis
    ("NVDA", "NVIDIA", "Semis"), ("AMD", "Advanced Micro Devices", "Semis"), ("TSM", "TSMC", "Semis"),
    ("AVGO", "Broadcom", "Semis"), ("INTC", "Intel", "Semis"), ("MU", "Micron", "Semis"),
    ("QCOM", "Qualcomm", "Semis"), ("ASML", "ASML", "Semis"), ("AMAT", "Applied Materials", "Semis"),
    ("LRCX", "Lam Research", "Semis"), ("ARM", "Arm Holdings", "Semis"), ("TXN", "Texas Instruments", "Semis"),
    ("MRVL", "Marvell", "Semis"), ("SMH", "VanEck Semiconductor ETF", "ETF"),
    # Defense
    ("LMT", "Lockheed Martin", "Defense"), ("RTX", "RTX", "Defense"), ("NOC", "Northrop Grumman", "Defense"),
    ("GD", "General Dynamics", "Defense"), ("BA", "Boeing", "Defense"), ("LHX", "L3Harris", "Defense"),
    ("HII", "Huntington Ingalls", "Defense"), ("KTOS", "Kratos Defense", "Defense"),
    ("RKLB", "Rocket Lab", "Defense"), ("ITA", "iShares US Aerospace & Defense", "ETF"),
    # Energy
    ("XOM", "Exxon Mobil", "Energy"), ("CVX", "Chevron", "Energy"), ("COP", "ConocoPhillips", "Energy"),
    ("OXY", "Occidental", "Energy"), ("SLB", "Schlumberger", "Energy"), ("EOG", "EOG Resources", "Energy"),
    ("MPC", "Marathon Petroleum", "Energy"), ("NEE", "NextEra Energy", "Energy"),
    ("ENPH", "Enphase", "Energy"), ("FSLR", "First Solar", "Energy"), ("XLE", "Energy Select SPDR", "ETF"),
    # Financials
    ("JPM", "JPMorgan Chase", "Financials"), ("BAC", "Bank of America", "Financials"),
    ("GS", "Goldman Sachs", "Financials"), ("MS", "Morgan Stanley", "Financials"),
    ("WFC", "Wells Fargo", "Financials"), ("C", "Citigroup", "Financials"), ("V", "Visa", "Financials"),
    ("MA", "Mastercard", "Financials"), ("BRK-B", "Berkshire Hathaway", "Financials"),
    ("BLK", "BlackRock", "Financials"), ("SCHW", "Charles Schwab", "Financials"), ("XLF", "Financial Select SPDR", "ETF"),
    # Crypto proxies
    ("COIN", "Coinbase", "Crypto"), ("MSTR", "Strategy (MicroStrategy)", "Crypto"), ("HOOD", "Robinhood", "Crypto"),
    ("MARA", "MARA Holdings", "Crypto"), ("RIOT", "Riot Platforms", "Crypto"), ("CLSK", "CleanSpark", "Crypto"),
    ("IBIT", "iShares Bitcoin Trust", "Crypto"), ("ETHA", "iShares Ethereum Trust", "Crypto"),
    ("BTC-USD", "Bitcoin", "Crypto"), ("ETH-USD", "Ethereum", "Crypto"),
    # Broad ETFs
    ("SPY", "SPDR S&P 500", "ETF"), ("IWM", "iShares Russell 2000", "ETF"), ("DIA", "SPDR Dow Jones", "ETF"),
    ("GLD", "SPDR Gold", "ETF"), ("TLT", "iShares 20+ Yr Treasury", "ETF"), ("EWJ", "iShares MSCI Japan", "ETF"),
    ("EFA", "iShares MSCI EAFE", "ETF"),
]
