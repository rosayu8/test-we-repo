import json
import time
from datetime import date
from pathlib import Path
import yfinance as yf

DATA_PATH = Path("mer-data.json")

PROTECTED_PREFIXES = ("TDB", "05089", "28749")

# Map TSX dot-suffix tickers to Yahoo Finance's hyphenated TSX format
YAHOO_TICKER_MAP = {
    "ZUAG.F": "ZUAG-F.TO",
}

# Fallback proxy tickers when Yahoo has no top_holdings for a Canadian ticker
HOLDINGS_PROXY_MAP = {
    "VEQT.TO": "VT",
    "XEQT.TO": "VT",
    "VGRO.TO": "AOR",
    "XGRO.TO": "AOR",
    "TGRO.TO": "AOR",
    "VDU.TO": "VEA",
    "XEF.TO": "IEFA",
    "VEE.TO": "VWO",
    "XSP.TO": "IVV",
    "XQQ.TO": "QQQ",
    "XHC.TO": "IXJ",
    "ZCN.TO": "EWC",
    "ZUAG.F": "AGG",
}

# Expand wrapper ETFs found inside fund-of-funds (VEQT, XEQT, VGRO, XGRO, VDU, VEE, XSP, XHC)
WRAPPER_EXPAND_MAP = {
    "VUN": "VTI",
    "VUN.TO": "VTI",
    "VCN": "EWC",
    "VCN.TO": "EWC",
    "VIU": "VEA",
    "VIU.TO": "VEA",
    "VEA": "VEA",
    "VWO": "VWO",
    "XTOT.TO": "ITOT",
    "ITOT": "ITOT",
    "XIC.TO": "EWC",
    "XEF.TO": "IEFA",
    "IEFA": "IEFA",
    "XEC.TO": "IEMG",
    "IVV": "IVV",
    "IXJ": "IXJ",
    "TPU": "ITOT",
    "TPU.TO": "ITOT",
    "CAUS": "VTI",
    "CACE": "EWC",
    "CADE": "VEA",
}


def is_protected(ticker: str) -> bool:
    up = ticker.upper()
    return up.startswith(PROTECTED_PREFIXES) or up[0].isdigit()


def fetch_raw_holdings(symbol: str, limit: int = 15) -> list[dict]:
    try:
        df = yf.Ticker(symbol).funds_data.top_holdings
        if df is None or df.empty:
            return []
        out = []
        for sym, row in df.head(limit).iterrows():
            name = str(row.get("Name", "")).strip()
            pct = float(row.get("Holding Percent", 0) or 0)
            if name and pct > 0:
                out.append({
                    "symbol": str(sym).strip() or name,
                    "name": name,
                    "weight": round(pct * 100, 2),
                })
        return out
    except Exception:
        return []


def expand_wrapper_holdings(holdings: list[dict], cache: dict) -> list[dict]:
    if not any(h["symbol"].upper() in WRAPPER_EXPAND_MAP for h in holdings):
        return holdings[:10]

    combined: dict[str, dict] = {}
    for h in holdings:
        up_sym = h["symbol"].upper()
        proxy = WRAPPER_EXPAND_MAP.get(up_sym)
        if proxy:
            if proxy not in cache:
                cache[proxy] = fetch_raw_holdings(proxy, limit=15)
                time.sleep(0.25)
            sub = cache[proxy]
            if sub:
                for s in sub:
                    key = s["symbol"].upper()
                    eff = (h["weight"] / 100.0) * s["weight"]
                    entry = combined.setdefault(key, {"symbol": s["symbol"], "name": s["name"], "weight": 0.0})
                    entry["weight"] += eff
                continue

        key = up_sym
        entry = combined.setdefault(key, {"symbol": h["symbol"], "name": h["name"], "weight": 0.0})
        entry["weight"] += h["weight"]

    ranked = sorted(combined.values(), key=lambda x: x["weight"], reverse=True)[:10]
    for item in ranked:
        item["weight"] = round(item["weight"], 2)
    return ranked


def parse_yield(ticker_obj: yf.Ticker) -> float | None:
    try:
        info = ticker_obj.info or {}
        for field in ("trailingAnnualDividendYield", "dividendYield", "yield"):
            val = info.get(field)
            if isinstance(val, (int, float)) and 0 < val < 0.5:
                return round(float(val) * 100, 2)
        return 0.0
    except Exception:
        return None


def main() -> None:
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    mer_map: dict = data.get("merMap", {})
    fund_details: dict = data.setdefault("fundDetails", {})
    today = date.today().isoformat()
    wrapper_cache: dict[str, list[dict]] = {}

    for ticker in list(mer_map.keys()):
        if is_protected(ticker):
            print(f"[SKIP] Protected manual ticker: {ticker}")
            continue

        yahoo_sym = YAHOO_TICKER_MAP.get(ticker, ticker)
        try:
            t = yf.Ticker(yahoo_sym)
            yield_pct = parse_yield(t)
            raw_holdings = fetch_raw_holdings(yahoo_sym, limit=15)

            if not raw_holdings and ticker in HOLDINGS_PROXY_MAP:
                proxy_sym = HOLDINGS_PROXY_MAP[ticker]
                raw_holdings = fetch_raw_holdings(proxy_sym, limit=15)
                if raw_holdings:
                    print(f"[PROXY] {ticker} -> {proxy_sym}")

            top_holdings = expand_wrapper_holdings(raw_holdings, wrapper_cache) if raw_holdings else []

            prev = fund_details.get(ticker, {})
            fund_details[ticker] = {
                "yield": yield_pct if yield_pct is not None else prev.get("yield", 0),
                "topHoldings": top_holdings if top_holdings else prev.get("topHoldings", []),
                "updatedAt": today,
            }

            top_label = (
                f"{fund_details[ticker]['topHoldings'][0]['symbol']} {fund_details[ticker]['topHoldings'][0]['weight']}%"
                if fund_details[ticker]["topHoldings"]
                else "none"
            )
            print(
                f"[OK] {ticker}: MER={mer_map[ticker]}% (kept) | Yield={fund_details[ticker]['yield']}% | Top={top_label}"
            )
        except Exception as exc:
            print(f"[WARN] {ticker}: {exc}")

        time.sleep(0.35)

    DATA_PATH.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print("Finished updating mer-data.json")


if __name__ == "__main__":
    main()
