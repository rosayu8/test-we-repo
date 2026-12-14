import json
import math
from datetime import datetime, timezone
from pathlib import Path
import yfinance as yf

DATA_FILE = Path("mer-data.json")

# Skip internal broker/FundSERV codes that don't exist on Yahoo Finance
PROTECTED_PREFIXES = ("05089", "28749")

# Map non-standard or mutual fund tickers to Yahoo Finance symbols
YAHOO_TICKER_MAP = {
    "ZUAG.F": "ZUAG-F.TO",
    "TDB900": "0P000071WA.TO",
    "TDB902": "0P000071W8.TO",
    "TDB909": "0P000071B1.TO",
    "TDB911": "0P000071AX.TO",
}

# Alias normalization for underlying fund-of-fund ETFs returned inside topHoldings
CHILD_TICKER_ALIASES = {
    "UN": "VUN.TO",
    "VUN": "VUN.TO",
    "VCN": "VCN.TO",
    "VIU": "VIU.TO",
    "VEE": "VEE.TO",
    "VAB": "VAB.TO",
    "VBG": "VBG.TO",
    "VBU": "VBU.TO",
    "XIC": "XIC.TO",
    "XEF": "XEF.TO",
    "XEC": "XEC.TO",
    "XTOT": "XTOT.TO",
    "XBB": "XBB.TO",
    "TPE": "TPE.TO",
    "TPU": "TPU.TO",
    "TTP": "TTP.TO",
    "TDB": "TDB.TO",
    "ZAG": "ZAG.TO",
    "ZCN": "ZCN.TO",
    "ZSP": "ZSP.TO",
    "ZEA": "ZEA.TO",
    "ZEM": "ZEM.TO",
}


def is_protected(ticker: str) -> bool:
    clean = ticker.upper().strip()
    return any(clean.startswith(prefix) for prefix in PROTECTED_PREFIXES)


def resolve_child_symbol(raw_sym: str) -> str:
    sym = raw_sym.upper().strip()
    if sym in CHILD_TICKER_ALIASES:
        return CHILD_TICKER_ALIASES[sym]
    return sym


def safe_float(val, default=None):
    try:
        num = float(val)
        if math.isnan(num) or math.isinf(num):
            return default
        return num
    except (TypeError, ValueError):
        return default


def fetch_yahoo_fund_details(yahoo_symbol: str) -> dict | None:
    try:
        tk = yf.Ticker(yahoo_symbol)
        info = tk.info or {}

        # Extract trailing/forward annual dividend yield as a percentage (e.g. 2.15 for 2.15%)
        raw_yield = (
            info.get("yield")
            or info.get("trailingAnnualDividendYield")
            or info.get("dividendYield")
        )
        yield_pct = 0.0
        parsed_yield = safe_float(raw_yield)
        if parsed_yield is not None and parsed_yield > 0:
            # yfinance returns yield/trailingAnnualDividendYield as decimal (0.0215)
            # and dividendYield sometimes already in % (2.15)
            if parsed_yield < 0.25:
                yield_pct = round(parsed_yield * 100, 4)
            else:
                yield_pct = round(parsed_yield, 4)

        # Extract Top 10 holdings
        top_holdings = []
        try:
            funds_data = tk.funds_data
            holdings_df = getattr(funds_data, "top_holdings", None)
            if holdings_df is not None and not holdings_df.empty:
                for idx, row in holdings_df.head(10).iterrows():
                    sym = str(idx).strip() if idx is not None else ""
                    name = str(row.get("Name") or row.get("name") or sym).strip()
                    raw_wt = safe_float(
                        row.get("Holding Percent")
                        if "Holding Percent" in row
                        else row.get("holdingPercent")
                    )
                    if raw_wt is not None and raw_wt > 0:
                        wt_pct = round(raw_wt * 100, 4) if raw_wt <= 1.0 else round(raw_wt, 4)
                        top_holdings.append(
                            {
                                "symbol": sym,
                                "name": name,
                                "weight": wt_pct,
                            }
                        )
        except Exception as e:
            print(f"  [holdings warn] {yahoo_symbol}: {e}")

        if yield_pct == 0.0 and not top_holdings:
            return None

        return {
            "yield": yield_pct,
            "topHoldings": top_holdings,
            "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        }
    except Exception as e:
        print(f"  [error] {yahoo_symbol}: {e}")
        return None


def main():
    if not DATA_FILE.exists():
        raise FileNotFoundError(f"{DATA_FILE} not found")

    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    mer_map = data.get("merMap", {})
    fund_details = data.setdefault("fundDetails", {})

    # First pass: fetch yield and topHoldings for all funds in merMap
    for ticker in sorted(mer_map.keys()):
        if is_protected(ticker):
            print(f"Skipping protected ticker: {ticker}")
            continue
        yahoo_sym = YAHOO_TICKER_MAP.get(ticker, ticker)
        print(f"Fetching {ticker} -> {yahoo_sym}...")
        fetched = fetch_yahoo_fund_details(yahoo_sym)
        if fetched:
            fund_details[ticker] = fetched
            print(f"  OK: yield={fetched['yield']}%, holdings={len(fetched['topHoldings'])}")

    # Second pass: fetch topHoldings for underlying ETFs held inside funds-of-funds
    child_tickers = set()
    for details in list(fund_details.values()):
        for h in details.get("topHoldings", []):
            raw_sym = (h.get("symbol") or "").upper().strip()
            if not raw_sym:
                continue
            resolved = resolve_child_symbol(raw_sym)
            if resolved not in fund_details and not is_protected(resolved):
                child_tickers.add(resolved)

    for child_ticker in sorted(child_tickers):
        yahoo_sym = YAHOO_TICKER_MAP.get(child_ticker, child_ticker)
        print(f"Fetching underlying ETF {child_ticker} -> {yahoo_sym}...")
        fetched = fetch_yahoo_fund_details(yahoo_sym)
        if fetched and fetched.get("topHoldings"):
            fund_details[child_ticker] = fetched
            print(f"  OK (underlying): holdings={len(fetched['topHoldings'])}")

    data["lastUpdated"] = datetime.now(timezone.utc).isoformat()
    DATA_FILE.write_text(
        json.dumps(data, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    print("Saved updated mer-data.json successfully.")


if __name__ == "__main__":
    main()
