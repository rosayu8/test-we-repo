import fs from "node:fs/promises";
import path from "node:path";

const DATA_PATH = path.resolve("mer-data.json");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Verified BlackRock / iShares product paths
const ISHARES_FUNDS = {
  // Canada
  "XEQT.TO": { region: "ca", path: "309480/ishares-core-equity-etf-portfolio", file: "XEQT" },
  "XGRO.TO": { region: "ca", path: "239447/ishares-balanced-growth-coreportfoliotm-fund", file: "XGRO" },
  "XEF.TO":  { region: "ca", path: "251421/ishares-msci-eafe-imi-index-etf", file: "XEF" },
  "XSP.TO":  { region: "ca", path: "239727/ishares-sp-500-index-etf-cadhedged-fund", file: "XSP" },
  "XQQ.TO":  { region: "ca", path: "239698/ishares-nasdaq-100-index-etf-cadhedged-fund", file: "XQQ" },
  "XHC.TO":  { region: "ca", path: "239743/ishares-global-healthcare-index-etf-cadhedged-fund", file: "XHC" },
  "XRE.TO":  { region: "ca", path: "239843/ishares-sptsx-capped-reit-index-etf", file: "XRE" },
  "XST.TO":  { region: "ca", path: "239838/ishares-sptsx-capped-consumer-staples-index-etf", file: "XST" },

  // Underlying wrappers for XEQT / XGRO / XHC / XSP
  "XIC":     { region: "ca", path: "239837/ishares-sptsx-capped-composite-index-etf", file: "XIC" },
  "XTOT":    { region: "ca", path: "343898/ishares-core-s-p-total-u-s-stock-market-index-etf", file: "XTOT" },
  "XUU":     { region: "ca", path: "272104/ishares-core-sp-us-total-market-index-etf", file: "XUU" },
  "XEC":     { region: "ca", path: "251423/ishares-msci-emerging-markets-imi-index-etf", file: "XEC" },
  "ITOT":    { region: "us", path: "239724/ishares-core-sp-total-us-stock-market-etf", file: "ITOT" },
  "IVV":     { region: "us", path: "239726/ishares-core-sp-500-etf", file: "IVV" },
  "IXJ":     { region: "us", path: "239744/ishares-global-healthcare-etf", file: "IXJ" },

  // US
  "IJH":     { region: "us", path: "239763/ishares-core-sp-mid-cap-etf", file: "IJH" },
  "IJR":     { region: "us", path: "239774/ishares-core-sp-small-cap-etf", file: "IJR" },
  "IXC":     { region: "us", path: "239741/ishares-global-energy-etf", file: "IXC" },
  "ICF":     { region: "us", path: "239482/ishares-select-u-s-reit-etf", file: "ICF" },
  "REET":    { region: "us", path: "268752/ishares-global-reit-etf", file: "REET" },
  "SCZ":     { region: "us", path: "239627/ishares-msci-eafe-small-cap-etf", file: "SCZ" },
  "SGOV":    { region: "us", path: "314116/ishares-0-3-month-treasury-bond-etf", file: "SGOV" },
  "EMXC":    { region: "us", path: "288504/ishares-msci-emerging-markets-ex-china-etf", file: "EMXC" },
  "EWG":     { region: "us", path: "239650/ishares-msci-germany-etf", file: "EWG" },
  "EWL":     { region: "us", path: "239685/ishares-msci-switzerland-etf", file: "EWL" },
  "EWS":     { region: "us", path: "239678/ishares-msci-singapore-etf", file: "EWS" },
  "EWU":     { region: "us", path: "239690/ishares-msci-united-kingdom-etf", file: "EWU" },
  "EWY":     { region: "us", path: "239681/ishares-msci-south-korea-etf", file: "EWY" }
};

const WRAPPER_SYMBOL_MAP = {
  XIC: "XIC",
  XTOT: "XTOT",
  XUU: "XUU",
  XEF: "XEF.TO",
  XEC: "XEC",
  ITOT: "ITOT",
  IVV: "IVV",
  IXJ: "IXJ"
};

const VANGUARD_FUNDS = {
  "VEQT.TO": { region: "ca", fundId: "9692", ticker: "VEQT" },
  "VGRO.TO": { region: "ca", fundId: "9579", ticker: "VGRO" },
  "VDU.TO":  { region: "ca", fundId: "9558", ticker: "VDU" },
  "VEE.TO":  { region: "ca", fundId: "9556", ticker: "VEE" },
  "VVL.TO":  { region: "ca", fundId: "9795", ticker: "VVL" },
  "VOO":     { region: "us", portId: "0968", ticker: "VOO" },
  "VT":      { region: "us", portId: "3141", ticker: "VT" },
  "VFH":     { region: "us", portId: "0954", ticker: "VFH" }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cache = new Map();

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

async function fetchIsharesRaw(key, limit = 25) {
  if (cache.has(`blk:${key}`)) return cache.get(`blk:${key}`);
  const cfg = ISHARES_FUNDS[key];
  if (!cfg) return null;

  const base =
    cfg.region === "ca"
      ? `https://www.blackrock.com/ca/investors/en/products/${cfg.path}/1464253357814.ajax`
      : `https://www.blackrock.com/us/individual/products/${cfg.path}/1464253357814.ajax`;
  const url = `${base}?fileType=csv&fileName=${cfg.file}_holdings&dataType=fund`;

  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/csv,text/plain,*/*" }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);

  // Strip UTF-8 BOM so header matching works on US iShares CSVs
  const text = (await res.text()).replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);

  const headerIdx = lines.findIndex((l) => {
    const clean = l.replace(/^\uFEFF/, "").trim();
    return /^"?(Ticker|Name|Issuer Ticker)"?,/i.test(clean) && /weight/i.test(clean);
  });

  if (headerIdx === -1) {
    console.warn(`[DEBUG] ${key} CSV first 12 lines:\n${lines.slice(0, 12).join("\n")}`);
    return null;
  }

  const headers = parseCsvLine(lines[headerIdx]).map((h) => h.toLowerCase());
  const tickerCol = headers.findIndex((h) => h === "ticker" || h === "issuer ticker");
  const nameCol = headers.findIndex((h) => h === "name" || h === "security name");
  const assetClassCol = headers.indexOf("asset class");
  const weightCol = headers.findIndex((h) => h.startsWith("weight"));
  if (nameCol === -1 || weightCol === -1) return null;

  const rows = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cols = parseCsvLine(lines[i]);
    const name = cols[nameCol] || "";
    const sym = tickerCol !== -1 ? (cols[tickerCol] || "").toUpperCase() : "";
    const assetClass = assetClassCol !== -1 ? (cols[assetClassCol] || "").toLowerCase() : "";
    const weight = parseFloat((cols[weightCol] || "").replace(/[%,]/g, ""));

    if (!name || Number.isNaN(weight) || weight <= 0) continue;
    if (
      assetClass.includes("cash") ||
      assetClass.includes("derivative") ||
      /^(USD|CAD|EUR|JPY|GBP|CHF|AUD|HKD|SGD|KRW|INR|TWD)$/i.test(sym)
    ) {
      continue;
    }

    rows.push({ symbol: sym || name, name, weight });
    if (rows.length >= limit) break;
  }

  cache.set(`blk:${key}`, rows);
  return rows;
}

async function getIsharesTop10(ticker, depth = 0) {
  const raw = await fetchIsharesRaw(ticker, depth === 0 ? 25 : 20);
  if (!raw || raw.length === 0) return null;

  const hasWrappers = depth === 0 && raw.some((r) => WRAPPER_SYMBOL_MAP[r.symbol]);
  if (!hasWrappers) {
    return raw.slice(0, 10).map((r) => ({
      symbol: r.symbol,
      name: r.name,
      weight: Number(r.weight.toFixed(2))
    }));
  }

  // Recursively expand wrapper ETFs; if a child fails, fall back to the wrapper itself
  const combined = new Map();
  for (const item of raw) {
    const childKey = WRAPPER_SYMBOL_MAP[item.symbol];
    if (childKey) {
      try {
        await sleep(250);
        // Use ITOT as fallback proxy if XTOT URL changes
        const childHoldings =
          (await fetchIsharesRaw(childKey, 20)) ||
          (childKey === "XTOT" ? await fetchIsharesRaw("ITOT", 20) : null);

        if (childHoldings && childHoldings.length > 0) {
          for (const ch of childHoldings) {
            const k = ch.symbol || ch.name;
            const effWeight = (item.weight / 100) * ch.weight;
            const prev = combined.get(k) || { symbol: ch.symbol, name: ch.name, weight: 0 };
            prev.weight += effWeight;
            combined.set(k, prev);
          }
          continue;
        }
      } catch (e) {
        console.warn(`[WARN] Wrapper ${childKey} expansion skipped (${e.message}), keeping wrapper weight`);
      }
    }

    const k = item.symbol || item.name;
    const prev = combined.get(k) || { symbol: item.symbol, name: item.name, weight: 0 };
    prev.weight += item.weight;
    combined.set(k, prev);
  }

  return Array.from(combined.values())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 10)
    .map((r) => ({
      symbol: r.symbol,
      name: r.name,
      weight: Number(r.weight.toFixed(2))
    }));
}

async function getVanguardCanadaTop10(vCfg) {
  const candidates = [
    `https://www.vanguard.ca/api/investments/product-details/fund/${vCfg.fundId}/holdings`,
    `https://www.vanguard.ca/content/mvc/investments/product-details/fund/${vCfg.fundId}/holdings.json`
  ];

  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": UA,
          Accept: "application/json, text/plain, */*",
          Referer: `https://www.vanguard.ca/en/product/etf/equity/${vCfg.fundId}/`
        }
      });
      if (!res.ok) continue;
      const json = await res.json();
      const list =
        json?.holdings ||
        json?.data?.holdings ||
        json?.equityHoldings ||
        json?.fund?.holdings ||
        (Array.isArray(json) ? json : []);

      const parsed = list
        .map((h) => ({
          symbol: (h.ticker || h.symbol || h.sedol || h.name || "").trim(),
          name: (h.name || h.holdingName || h.securityName || "").trim(),
          weight: Number(
            parseFloat(h.marketValuePercentage ?? h.weight ?? h.percentOfFund ?? 0).toFixed(2)
          )
        }))
        .filter((h) => h.name && h.weight > 0)
        .slice(0, 10);

      if (parsed.length > 0) return parsed;
    } catch {
      // try next candidate
    }
  }
  throw new Error(`No Vanguard CA endpoint matched for ${vCfg.ticker} (${vCfg.fundId})`);
}

async function getVanguardUsTop10(vCfg) {
  const url = `https://investor.vanguard.com/investment-products/etfs/profile/api/${vCfg.ticker}/portfolio-holding/stock`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "application/json, text/plain, */*",
      Referer: `https://investor.vanguard.com/investment-products/etfs/profile/${vCfg.ticker.toLowerCase()}`
    }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for Vanguard US ${vCfg.ticker}`);
  const json = await res.json();

  const list =
    json?.fund?.entity ||
    json?.holdings ||
    json?.data ||
    (Array.isArray(json) ? json : []);

  return list
    .map((h) => ({
      symbol: (h.ticker || h.symbol || "").trim(),
      name: (h.longName || h.shortName || h.name || "").trim(),
      weight: Number(parseFloat(h.percentWeight ?? h.weight ?? 0).toFixed(2))
    }))
    .filter((h) => h.name && h.weight > 0)
    .slice(0, 10);
}

async function main() {
  const data = JSON.parse(await fs.readFile(DATA_PATH, "utf8"));
  data.merMap = data.merMap || {};
  data.fundDetails = data.fundDetails || {};

  for (const ticker of Object.keys(data.merMap)) {
    try {
      let topHoldings = null;

      if (ISHARES_FUNDS[ticker]) {
        topHoldings = await getIsharesTop10(ticker);
      } else if (VANGUARD_FUNDS[ticker]) {
        const vCfg = VANGUARD_FUNDS[ticker];
        topHoldings =
          vCfg.region === "ca"
            ? await getVanguardCanadaTop10(vCfg)
            : await getVanguardUsTop10(vCfg);
      } else {
        continue;
      }

      if (topHoldings && topHoldings.length > 0) {
        const prev = data.fundDetails[ticker] || {};
        data.fundDetails[ticker] = {
          ...prev,
          topHoldings,
          updatedAt: new Date().toISOString().slice(0, 10)
        };
        console.log(
          `[OK] ${ticker}: saved ${topHoldings.length} holdings (top: ${topHoldings[0].symbol} ${topHoldings[0].weight}%)`
        );
      } else {
        console.warn(`[EMPTY] ${ticker}: no holdings parsed`);
      }
    } catch (err) {
      console.warn(`[WARN] ${ticker}: ${err.message}`);
    }

    await sleep(350);
  }

  await fs.writeFile(DATA_PATH, JSON.stringify(data, null, 2) + "\n", "utf8");
  console.log("Finished updating mer-data.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
