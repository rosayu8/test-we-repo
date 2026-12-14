import json
import time
from datetime import date
from pathlib import Path
import yfinance as yf

DATA_PATH = Path("mer-data.json")

# Skip internal broker/FundSERV codes that don't exist on Yahoo Finance
PROTECTED_PREFIXES = ("05089", "28749")

# Map non-standard tickers to Yahoo Finance symbols (TSX hyphenated class & Canadian mutual fund .CF suffix)
YAHOO_TICKER_MAP = {
    "ZUAG.F": "ZUAG-F.TO",
    "TDB900": "0P000071WA.TO",
    "TDB902": "0P000071W8.TO",
    "TDB909": "0P000071B1.TO",
    "TDB911": "0P000071AX.TO",
}


def is_protected(ticker: str) -> bool:
    up = ticker.upper()
    return up.startswith(PROTECTED_PREFIXES) or up[0].isdigit()


def parse_top_holdings(ticker_obj: yf.Ticker) -> list[dict]:
    try:
        df = ticker_obj.funds_data.top_holdings
        if df is None or df.empty:
            return []
        holdings = []
        for sym, row in df.head(10).iterrows():
            name = str(row.get("Name", "")).strip()
            pct = float(row.get("Holding Percent", 0) or 0)
            if name and pct > 0:
                holdings.append({
                    "symbol": str(sym).strip() or name,
                    "name": name,
                    "weight": round(pct * 100, 2),
                })
        return holdings
    except Exception:
        return []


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

    for ticker in list(mer_map.keys()):
        if is_protected(ticker):
            print(f"[SKIP] Internal broker code: {ticker}")
            continue

        yahoo_sym = YAHOO_TICKER_MAP.get(ticker, ticker)
        try:
            t = yf.Ticker(yahoo_sym)
            yield_pct = parse_yield(t)
            top_holdings = parse_top_holdings(t)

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
