import fs from "node:fs/promises";
import path from "node:path";

const DATA_PATH = path.resolve("mer-data.json");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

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

  // Underlying wrappers
  "XIC":     { region: "ca", path: "239837/ishares-sptsx-capped-composite-index-etf", file: "XIC" },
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

// Map XTOT (US Total Market wrapper inside XEQT) to ITOT (same S&P Total US Market portfolio)
const WRAPPER_SYMBOL_MAP = {
  XIC: "XIC",
  XTOT: "ITOT",
  XEF: "XEF.TO",
  XEC: "XEC",
  ITOT: "ITOT",
  IVV: "IVV",
  IXJ: "IXJ"
};

const VANGUARD_FUNDS = {
  "VEQT.TO": { region: "ca", portId: "9692", ticker: "veqt" },
  "VGRO.TO": { region: "ca", portId: "9579", ticker: "vgro" },
  "VDU.TO":  { region: "ca", portId: "9558", ticker: "vdu" },
  "VEE.TO":  { region: "ca", portId: "9556", ticker: "vee" },
  "VVL.TO":  { region: "ca", portId: "9795", ticker: "vvl" },
  "VOO":     { region: "us", portId: "0968", ticker: "voo" },
  "VT":      { region: "us", portId: "3141", ticker: "vt" },
  "VFH":     { region: "us", portId: "0954", ticker: "vfh" }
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

async function resolveIsharesCsvUrl(cfg) {
  if (cfg.region === "ca") {
    return `https://www.blackrock.com/ca/investors/en/products/${cfg.path}/1464253357814.ajax?fileType=csv&fileName=${cfg.file}_holdings&dataType=fund`;
  }
  // For US iShares, bypass the investor role gate with switchLocale=y & discover exact .ajax link
  const pageUrl = `https://www.blackrock.com/us/individual/products/${cfg.path}?switchLocale=y&siteEntryPassthrough=true`;
  const pageRes = await fetch(pageUrl, { headers: { "User-Agent": UA } });
  if (!pageRes.ok) throw new Error(`HTTP ${pageRes.status} on product page ${pageUrl}`);
  const html = await pageRes.text();
  const match = html.match(/href="([^"]+\.ajax\?fileType=csv[^"]+)"/i);
  if (match?.[1]) {
    const rel = match[1].replace(/&amp;/g, "&");
    return `https://www.blackrock.com${rel}&switchLocale=y&siteEntryPassthrough=true`;
  }
  return `https://www.blackrock.com/us/individual/products/${cfg.path}/1464253357814.ajax?fileType=csv&fileName=${cfg.file}_holdings&dataType=fund&switchLocale=y&siteEntryPassthrough=true`;
}

async function fetchIsharesRaw(key, limit = 25) {
  if (cache.has(`blk:${key}`)) return cache.get(`blk:${key}`);
  const cfg = ISHARES_FUNDS[key];
  if (!cfg) return null;

  const url = await resolveIsharesCsvUrl(cfg);
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/csv,text/plain,*/*" }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);

  const text = (await res.text()).replace(/^\uFEFF/, "");
  if (text.trim().startsWith("<!DOCTYPE") || text.trim().startsWith("<html")) {
    throw new Error(`Received HTML splash page instead of CSV for ${key}`);
  }

  const lines = text.split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => {
    const clean = l.replace(/^\uFEFF/, "").trim();
    return /^"?(Ticker|Name|Issuer Ticker)"?,/i.test(clean) && /weight/i.test(clean);
  });
  if (headerIdx === -1) return null;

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

  const combined = new Map();
  for (const item of raw) {
    const childKey = WRAPPER_SYMBOL_MAP[item.symbol];
    if (childKey) {
      try {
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
      } catch (e) {
        console.warn(`[WARN] Wrapper ${childKey} expansion skipped (${e.message})`);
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
  const url = `https://api.vanguard.com/rs/gre/gra/1.7.0/datasets/caw-urd-product-port-hold.jsonp?vars=portId:${vCfg.portId},issueType:S`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Referer: "https://www.vanguard.ca/" }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for Vanguard CA ${vCfg.ticker}`);
  const rawText = await res.text();
  const jsonStr = rawText.replace(/^[^{]*\(/, "").replace(/\);?\s*$/, "");
  const json = JSON.parse(jsonStr);

  const list = json?.fund?.entity || json?.holdings || json?.data || [];
  return list
    .map((h) => ({
      symbol: (h.ticker || h.symbol || h.sedol || "").trim(),
      name: (h.longName || h.shortName || h.name || "").trim(),
      weight: Number(parseFloat(h.percentWeight ?? h.marketValuePercentage ?? h.weight ?? 0).toFixed(2))
    }))
    .filter((h) => h.name && h.weight > 0)
    .slice(0, 10);
}

async function getVanguardUsTop10(vCfg) {
  // Lowercase ticker in path is required on investor.vanguard.com
  const url = `https://investor.vanguard.com/investment-products/etfs/profile/api/${vCfg.ticker}/portfolio-holding/stock`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "application/json, text/plain, */*",
      Referer: `https://investor.vanguard.com/investment-products/etfs/profile/${vCfg.ticker}`
    }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for Vanguard US ${vCfg.ticker}`);
  const json = await res.json();

  const list = json?.fund?.entity || json?.holdings || json?.data || [];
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
