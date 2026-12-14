import json
import time
from datetime import date
from pathlib import Path
import yfinance as yf

DATA_PATH = Path("mer-data.json")

# Protected manual tickers (never overwrite MERs or touch broker/FundSERV codes)
PROTECTED_PREFIXES = ("TDB", "05089", "28749")

# Fallback proxy tickers for Canadian ETFs where Yahoo lacks top_holdings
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


def parse_yield_and_mer(ticker_obj: yf.Ticker) -> tuple[float | None, float | None]:
    try:
        info = ticker_obj.info or {}
        raw_yield = info.get("trailingAnnualDividendYield") or info.get("yield")
        yield_pct = None
        if isinstance(raw_yield, (int, float)) and 0 <= raw_yield < 0.5:
            yield_pct = round(float(raw_yield) * 100, 2)

        raw_mer = info.get("annualReportExpenseRatio")
        mer_pct = None
        if isinstance(raw_mer, (int, float)) and 0 < raw_mer < 0.1:
            mer_pct = round(float(raw_mer) * 100, 2)

        return yield_pct, mer_pct
    except Exception:
        return None, None


def main() -> None:
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    mer_map: dict = data.setdefault("merMap", {})
    fund_details: dict = data.setdefault("fundDetails", {})
    today = date.today().isoformat()

    for ticker in list(mer_map.keys()):
        if is_protected(ticker):
            print(f"[SKIP] Protected manual ticker: {ticker}")
            continue

        try:
            t = yf.Ticker(ticker)
            yield_pct, mer_pct = parse_yield_and_mer(t)
            top_holdings = parse_top_holdings(t)

            # Fallback to US equivalent ETF if Yahoo has no holdings for the .TO ticker
            if not top_holdings and ticker in HOLDINGS_PROXY_MAP:
                proxy_sym = HOLDINGS_PROXY_MAP[ticker]
                top_holdings = parse_top_holdings(yf.Ticker(proxy_sym))
                if top_holdings:
                    print(f"[PROXY] {ticker} -> {proxy_sym} ({len(top_holdings)} holdings)")

            # Keep existing MER unless Yahoo returns a valid expense ratio (or skip overwriting altogether)
            if mer_pct is not None and mer_map[ticker] != mer_pct:
                print(f"[MER] {ticker}: {mer_map[ticker]}% -> {mer_pct}%")
                mer_map[ticker] = mer_pct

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
                f"[OK] {ticker}: MER={mer_map[ticker]}% | Yield={fund_details[ticker]['yield']}% | Top={top_label}"
            )
        except Exception as exc:
            print(f"[WARN] {ticker}: {exc}")

        time.sleep(0.35)

    DATA_PATH.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print("Finished updating mer-data.json")


if __name__ == "__main__":
    main()
