import fs from "node:fs/promises";
import path from "node:path";

const DATA_PATH = path.resolve("mer-data.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Verified BlackRock / iShares product paths
const ISHARES_FUNDS = {
  // Canada (blackrock.com/ca/investors/en/products/...)
  "XEQT.TO": { region: "ca", path: "309480/ishares-core-equity-etf-portfolio", file: "XEQT" },
  "XGRO.TO": { region: "ca", path: "239447/ishares-balanced-growth-coreportfoliotm-fund", file: "XGRO" },
  "XEF.TO":  { region: "ca", path: "251421/ishares-msci-eafe-imi-index-etf", file: "XEF" },
  "XSP.TO":  { region: "ca", path: "239727/ishares-sp-500-index-etf-cadhedged-fund", file: "XSP" },
  "XQQ.TO":  { region: "ca", path: "239698/ishares-nasdaq-100-index-etf-cadhedged-fund", file: "XQQ" },
  "XHC.TO":  { region: "ca", path: "239743/ishares-global-healthcare-index-etf-cadhedged-fund", file: "XHC" },
  "XRE.TO":  { region: "ca", path: "239843/ishares-sptsx-capped-reit-index-etf", file: "XRE" },
  "XST.TO":  { region: "ca", path: "239838/ishares-sptsx-capped-consumer-staples-index-etf", file: "XST" },
  // Underlying iShares wrappers used to recursively expand XEQT/XGRO/XHC
  "XIC":     { region: "ca", path: "239837/ishares-sptsx-capped-composite-index-etf", file: "XIC" },
  "XTOT":    { region: "ca", path: "343898/ishares-core-sp-total-us-stock-market-index-etf", file: "XTOT" },
  "XEC":     { region: "ca", path: "251423/ishares-msci-emerging-markets-imi-index-etf", file: "XEC" },
  "ITOT":    { region: "us", path: "239724/ishares-core-sp-total-us-stock-market-etf", file: "ITOT" },
  "IXJ":     { region: "us", path: "239744/ishares-global-healthcare-etf", file: "IXJ" },

  // US (blackrock.com/us/individual/products/...)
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

// Map underlying wrapper ETF symbols found inside XEQT/XGRO/XHC CSVs to ISHARES_FUNDS keys
const WRAPPER_SYMBOL_MAP = {
  "XIC": "XIC",
  "XTOT": "XTOT",
  "XEF": "XEF.TO",
  "XEC": "XEC",
  "ITOT": "ITOT",
  "IXJ": "IXJ"
};

// Verified Vanguard Canada (fundId) & Vanguard US (portId) funds
const VANGUARD_FUNDS = {
  "VEQT.TO": { region: "ca", fundId: "9692" },
  "VGRO.TO": { region: "ca", fundId: "9579" },
  "VDU.TO":  { region: "ca", fundId: "9558" },
  "VEE.TO":  { region: "ca", fundId: "9556" },
  "VVL.TO":  { region: "ca", fundId: "9795" },
  "VOO":     { region: "us", portId: "0968" },
  "VT":      { region: "us", portId: "3141" },
  "VFH":     { region: "us", portId: "0954" }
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

  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const text = await res.text();

  const lines = text.split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => /^"?(Ticker|Name)"?,/i.test(l.trim()));
  if (headerIdx === -1) return null;

  const headers = parseCsvLine(lines[headerIdx]).map((h) => h.toLowerCase());
  const tickerCol = headers.indexOf("ticker");
  const nameCol = headers.indexOf("name");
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
    const weight = parseFloat((cols[weightCol] || "").replace(/,/g, ""));

    if (!name || Number.isNaN(weight) || weight <= 0) continue;
    if (assetClass.includes("cash") || assetClass.includes("derivative") || /^(USD|CAD|EUR|JPY|GBP|CHF)$/i.test(sym)) {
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

  // Check if this is a wrapper ETF (e.g., XEQT, XGRO, XHC) holding underlying iShares ETFs
  const hasWrappers = depth === 0 && raw.some((r) => WRAPPER_SYMBOL_MAP[r.symbol]);
  if (!hasWrappers) {
    return raw.slice(0, 10).map((r) => ({
      symbol: r.symbol,
      name: r.name,
      weight: Number(r.weight.toFixed(2))
    }));
  }

  // Recursively expand wrapper ETFs into look-through underlying stocks
  const combined = new Map();
  for (const item of raw) {
    const childKey = WRAPPER_SYMBOL_MAP[item.symbol];
    if (childKey) {
      await sleep(250);
      const childHoldings = await fetchIsharesRaw(childKey, 20);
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

async function getVanguardCanadaTop10(fundId) {
  const url = `https://www.vanguard.ca/api/pro/v1/products/${fundId}/holdings?limit=15&offset=0`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for Vanguard CA ${fundId}`);
  const json = await res.json();

  const list =
    json?.holdings ||
    json?.data?.holdings ||
    json?.equityHoldings ||
    (Array.isArray(json) ? json : []);

  return list
    .map((h) => ({
      symbol: (h.ticker || h.symbol || h.sedol || h.name || "").trim(),
      name: (h.name || h.holdingName || h.securityName || "").trim(),
      weight: Number(
        parseFloat(h.marketValuePercentage ?? h.weight ?? h.percentOfFund ?? 0).toFixed(2)
      )
    }))
    .filter((h) => h.name && h.weight > 0)
    .slice(0, 10);
}

async function getVanguardUsTop10(portId) {
  const url = `https://api.vanguard.com/rs/gre/gra/1.7.0/datasets/urd-product-port-hold.jsonp?vars=portId:${portId},issueType:S`;
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for Vanguard US ${portId}`);
  const rawText = await res.text();

  // Strip JSONP callback wrapper if present: callback({...});
  const jsonStr = rawText.replace(/^[^{]*\(/, "").replace(/\);?\s*$/, "");
  const json = JSON.parse(jsonStr);

  const list =
    json?.fund?.entity ||
    json?.holdings ||
    json?.data ||
    [];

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

  const tickers = Object.keys(data.merMap);
  for (const ticker of tickers) {
    try {
      let topHoldings = null;

      if (ISHARES_FUNDS[ticker]) {
        topHoldings = await getIsharesTop10(ticker);
      } else if (VANGUARD_FUNDS[ticker]) {
        const vCfg = VANGUARD_FUNDS[ticker];
        topHoldings =
          vCfg.region === "ca"
            ? await getVanguardCanadaTop10(vCfg.fundId)
            : await getVanguardUsTop10(vCfg.portId);
      } else {
        continue; // Non-BlackRock/Vanguard ticker (BMO, Global X, TD e-Series, etc.)
      }

      if (topHoldings && topHoldings.length > 0) {
        const prev = data.fundDetails[ticker] || {};
        data.fundDetails[ticker] = {
          ...prev,
          topHoldings,
          updatedAt: new Date().toISOString().slice(0, 10)
        };
        console.log(`[OK] ${ticker}: saved ${topHoldings.length} holdings (top: ${topHoldings[0].symbol} ${topHoldings[0].weight}%)`);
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