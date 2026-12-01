import "server-only";
import { db, nowIso } from "../db";
import { httpGet, ProviderError } from "./http";
import { provider } from "./registry";

export type Instrument = { symbol: string; name: string; category: "index" | "commodity" | "crypto" | "volatility" | "sector"; region?: string };

export const INSTRUMENTS: Instrument[] = [
  { symbol: "^GSPC", name: "S&P 500", category: "index", region: "US" },
  { symbol: "^IXIC", name: "Nasdaq Composite", category: "index", region: "US" },
  { symbol: "^DJI", name: "Dow Jones", category: "index", region: "US" },
  { symbol: "^FCHI", name: "CAC 40", category: "index", region: "Europe" },
  { symbol: "^STOXX50E", name: "Euro Stoxx 50", category: "index", region: "Europe" },
  { symbol: "^GDAXI", name: "DAX", category: "index", region: "Europe" },
  { symbol: "^FTSE", name: "FTSE 100", category: "index", region: "Europe" },
  { symbol: "^N225", name: "Nikkei 225", category: "index", region: "Asie" },
  { symbol: "^HSI", name: "Hang Seng", category: "index", region: "Asie" },
  { symbol: "^VIX", name: "VIX", category: "volatility", region: "US" },
  { symbol: "GC=F", name: "Or (future)", category: "commodity" },
  { symbol: "SI=F", name: "Argent (future)", category: "commodity" },
  { symbol: "BZ=F", name: "Brent (future)", category: "commodity" },
  { symbol: "CL=F", name: "WTI (future)", category: "commodity" },
  { symbol: "HG=F", name: "Cuivre (future)", category: "commodity" },
  { symbol: "NG=F", name: "Gaz naturel (future)", category: "commodity" },
  { symbol: "BTC-USD", name: "Bitcoin", category: "crypto" },
  { symbol: "ETH-USD", name: "Ether", category: "crypto" },
  { symbol: "SOL-USD", name: "Solana", category: "crypto" },
  { symbol: "XLK", name: "Technologie (ETF XLK)", category: "sector", region: "US" },
  { symbol: "XLF", name: "Finance (ETF XLF)", category: "sector", region: "US" },
  { symbol: "XLV", name: "Santé (ETF XLV)", category: "sector", region: "US" },
  { symbol: "XLE", name: "Énergie (ETF XLE)", category: "sector", region: "US" },
  { symbol: "XLY", name: "Conso. discrétionnaire (ETF XLY)", category: "sector", region: "US" },
  { symbol: "XLP", name: "Conso. de base (ETF XLP)", category: "sector", region: "US" },
  { symbol: "XLI", name: "Industrie (ETF XLI)", category: "sector", region: "US" },
  { symbol: "XLU", name: "Services publics (ETF XLU)", category: "sector", region: "US" },
  { symbol: "XLB", name: "Matériaux (ETF XLB)", category: "sector", region: "US" },
  { symbol: "XLRE", name: "Immobilier (ETF XLRE)", category: "sector", region: "US" },
  { symbol: "XLC", name: "Communication (ETF XLC)", category: "sector", region: "US" },
];

export type Quote = {
  symbol: string;
  provider: string;
  name: string;
  category: string;
  currency: string | null;
  value: number | null;
  prev_close: number | null;
  change: number | null;
  change_pct: number | null;
  as_of: string | null;
  retrieved_at: string;
  latency: string;
  latency_note: string | null;
  source_url: string | null;
  spark: string | null;
};

type YChart = {
  chart: {
    result?: {
      meta: { currency?: string; regularMarketPrice?: number; regularMarketTime?: number; exchangeName?: string; instrumentType?: string; longName?: string; shortName?: string };
      timestamp?: number[];
      indicators: { quote: { close: (number | null)[] }[] };
    }[];
    error?: { description?: string } | null;
  };
};

/** Delayed quote + 3-month daily closes. Returns null when the provider is disabled. */
export async function fetchYahoo(symbol: string, range = "3mo") {
  if (!provider("yahoo").enabled()) return null;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
  const res = await httpGet("yahoo", url, { headers: { "User-Agent": "Mozilla/5.0 (MONARCH personal research)" } });
  const j = (await res.json()) as YChart;
  const r = j.chart.result?.[0];
  if (!r) throw new ProviderError("yahoo", j.chart.error?.description ?? `Aucune donnée pour ${symbol}`);
  const closes = r.indicators.quote[0]?.close ?? [];
  const ts = r.timestamp ?? [];
  const pts: [number, number][] = [];
  ts.forEach((t, i) => {
    const c = closes[i];
    if (c != null && Number.isFinite(c)) pts.push([t * 1000, c]);
  });
  const price = r.meta.regularMarketPrice ?? pts.at(-1)?.[1] ?? null;
  const marketTime = r.meta.regularMarketTime ? r.meta.regularMarketTime * 1000 : pts.at(-1)?.[0] ?? null;
  // previous close = last daily close strictly before the session of regularMarketTime
  let prev: number | null = null;
  if (marketTime) {
    const day = new Date(marketTime).toISOString().slice(0, 10);
    for (let i = pts.length - 1; i >= 0; i--) {
      if (new Date(pts[i][0]).toISOString().slice(0, 10) < day) {
        prev = pts[i][1];
        break;
      }
    }
  }
  return {
    price,
    prev,
    currency: r.meta.currency ?? null,
    asOf: marketTime ? new Date(marketTime).toISOString() : null,
    name: r.meta.longName ?? r.meta.shortName ?? symbol,
    exchange: r.meta.exchangeName ?? null,
    spark: pts,
    url: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`,
  };
}

const upsert = () =>
  db().prepare(
    `INSERT OR REPLACE INTO market_quotes (symbol, provider, name, category, currency, value, prev_close, change, change_pct, as_of, retrieved_at, latency, latency_note, source_url, spark)
     VALUES (@symbol,@provider,@name,@category,@currency,@value,@prev_close,@change,@change_pct,@as_of,@retrieved_at,@latency,@latency_note,@source_url,@spark)`,
  );

export async function syncMarketQuotes(): Promise<{ ok: number; errors: string[] }> {
  const errors: string[] = [];
  let ok = 0;
  if (!provider("yahoo").enabled()) return { ok, errors: ["Fournisseur de cours désactivé (MONARCH_DISABLE_YAHOO=1) — configurez un fournisseur sous licence."] };
  const ins = upsert();
  const one = async (inst: Instrument) => {
    try {
      const q = await fetchYahoo(inst.symbol);
      if (!q || q.price == null) throw new Error("cours indisponible");
      const change = q.prev != null ? q.price - q.prev : null;
      ins.run({
        symbol: inst.symbol,
        provider: "yahoo",
        name: inst.name,
        category: inst.category,
        currency: q.currency,
        value: q.price,
        prev_close: q.prev,
        change,
        change_pct: change != null && q.prev ? change / q.prev : null,
        as_of: q.asOf,
        retrieved_at: nowIso(),
        latency: inst.category === "crypto" ? "delayed" : "delayed",
        latency_note: inst.category === "crypto" ? "Cotation continue, différée de quelques minutes" : "Différé (≈15–20 min selon la place) ou clôture",
        source_url: q.url,
        spark: JSON.stringify(q.spark.slice(-66)),
      });
      ok++;
    } catch (e) {
      errors.push(`${inst.name} : ${(e as Error).message}`);
    }
  };
  // small concurrent batches (the HTTP layer still paces calls per host)
  for (let i = 0; i < INSTRUMENTS.length; i += 6) await Promise.all(INSTRUMENTS.slice(i, i + 6).map(one));
  return { ok, errors };
}

// ------------------------- Official macro & FX (FRED, ECB) -------------------------

export type MacroDef = {
  id: string;
  provider: string; // "fred" | "ecb" | fallback label
  key: string; // FRED series id or ECB flow/key
  title: string;
  units: string;
  frequency: string;
  category: "rates" | "inflation" | "labour" | "fx";
  transform?: "yoy"; // computed deterministically from an index
  sourceUrl: string;
};

export const MACRO: MacroDef[] = [
  { id: "US10Y", provider: "fred", key: "DGS10", title: "Treasury US 10 ans", units: "%", frequency: "Quotidienne", category: "rates", sourceUrl: "https://fred.stlouisfed.org/series/DGS10" },
  { id: "US2Y", provider: "fred", key: "DGS2", title: "Treasury US 2 ans", units: "%", frequency: "Quotidienne", category: "rates", sourceUrl: "https://fred.stlouisfed.org/series/DGS2" },
  { id: "US3M", provider: "fred", key: "DGS3MO", title: "Treasury US 3 mois", units: "%", frequency: "Quotidienne", category: "rates", sourceUrl: "https://fred.stlouisfed.org/series/DGS3MO" },
  { id: "EFFR", provider: "fred", key: "DFF", title: "Fed Funds effectif", units: "%", frequency: "Quotidienne", category: "rates", sourceUrl: "https://fred.stlouisfed.org/series/DFF" },
  { id: "ECBDFR", provider: "ecb", key: "FM/D.U2.EUR.4F.KR.DFR.LEV", title: "BCE — taux de dépôt", units: "%", frequency: "Quotidienne", category: "rates", sourceUrl: "https://data.ecb.europa.eu/data/datasets/FM/FM.D.U2.EUR.4F.KR.DFR.LEV" },
  { id: "EA10Y", provider: "ecb", key: "YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y", title: "Zone euro AAA 10 ans", units: "%", frequency: "Quotidienne", category: "rates", sourceUrl: "https://data.ecb.europa.eu/data/datasets/YC" },
  { id: "EA2Y", provider: "ecb", key: "YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_2Y", title: "Zone euro AAA 2 ans", units: "%", frequency: "Quotidienne", category: "rates", sourceUrl: "https://data.ecb.europa.eu/data/datasets/YC" },
  { id: "USCPI", provider: "fred", key: "CPIAUCSL", title: "Inflation US (CPI, sur 1 an)", units: "%", frequency: "Mensuelle", category: "inflation", transform: "yoy", sourceUrl: "https://fred.stlouisfed.org/series/CPIAUCSL" },
  { id: "USCORE", provider: "fred", key: "CPILFESL", title: "Inflation sous-jacente US (sur 1 an)", units: "%", frequency: "Mensuelle", category: "inflation", transform: "yoy", sourceUrl: "https://fred.stlouisfed.org/series/CPILFESL" },
  { id: "EAHICP", provider: "ecb", key: "ICP/M.U2.N.000000.4.ANR", title: "Inflation zone euro (HICP, sur 1 an)", units: "%", frequency: "Mensuelle", category: "inflation", sourceUrl: "https://data.ecb.europa.eu/data/datasets/ICP" },
  { id: "USUNRATE", provider: "fred", key: "UNRATE", title: "Chômage US", units: "%", frequency: "Mensuelle", category: "labour", sourceUrl: "https://fred.stlouisfed.org/series/UNRATE" },
  { id: "EURUSD", provider: "ecb", key: "EXR/D.USD.EUR.SP00.A", title: "EUR/USD", units: "USD pour 1 EUR", frequency: "Quotidienne (≈16h CET)", category: "fx", sourceUrl: "https://data.ecb.europa.eu/data/datasets/EXR" },
  { id: "EURGBP", provider: "ecb", key: "EXR/D.GBP.EUR.SP00.A", title: "EUR/GBP", units: "GBP pour 1 EUR", frequency: "Quotidienne (≈16h CET)", category: "fx", sourceUrl: "https://data.ecb.europa.eu/data/datasets/EXR" },
  { id: "EURJPY", provider: "ecb", key: "EXR/D.JPY.EUR.SP00.A", title: "EUR/JPY", units: "JPY pour 1 EUR", frequency: "Quotidienne (≈16h CET)", category: "fx", sourceUrl: "https://data.ecb.europa.eu/data/datasets/EXR" },
  { id: "EURCHF", provider: "ecb", key: "EXR/D.CHF.EUR.SP00.A", title: "EUR/CHF", units: "CHF pour 1 EUR", frequency: "Quotidienne (≈16h CET)", category: "fx", sourceUrl: "https://data.ecb.europa.eu/data/datasets/EXR" },
  { id: "EURCNY", provider: "ecb", key: "EXR/D.CNY.EUR.SP00.A", title: "EUR/CNY", units: "CNY pour 1 EUR", frequency: "Quotidienne (≈16h CET)", category: "fx", sourceUrl: "https://data.ecb.europa.eu/data/datasets/EXR" },
];

function since(years: number) {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

/**
 * Official fallbacks when FRED is unreachable (FRED refuses some cloud hosts):
 * BLS for CPI / unemployment, New York Fed for EFFR. Treasury yields fall back to
 * Yahoo's CBOE yield indices (non-official, flagged in the source label).
 */
const FALLBACK: Record<string, { label: string; url: string; fetch: (from: string) => Promise<[string, number][]> }> = {
  CPIAUCSL: { label: "BLS (CPI-U, non CVS)", url: "https://www.bls.gov/cpi/", fetch: () => fetchBls("CUUR0000SA0") },
  CPILFESL: { label: "BLS (CPI-U hors alimentation et énergie, non CVS)", url: "https://www.bls.gov/cpi/", fetch: () => fetchBls("CUUR0000SA0L1E") },
  UNRATE: { label: "BLS (CPS)", url: "https://www.bls.gov/cps/", fetch: () => fetchBls("LNS14000000") },
  DFF: { label: "Federal Reserve Bank of New York (EFFR)", url: "https://www.newyorkfed.org/markets/reference-rates/effr", fetch: () => fetchNyFed() },
  DGS10: { label: "Yahoo Finance ^TNX (indice CBOE, non officiel)", url: "https://finance.yahoo.com/quote/%5ETNX", fetch: () => fetchYahooYield("^TNX") },
  DGS3MO: { label: "Yahoo Finance ^IRX (indice CBOE, non officiel)", url: "https://finance.yahoo.com/quote/%5EIRX", fetch: () => fetchYahooYield("^IRX") },
};

async function fetchBls(series: string): Promise<[string, number][]> {
  const res = await httpGet("bls", `https://api.bls.gov/publicAPI/v1/timeseries/data/${series}`, { headers: { "User-Agent": "MONARCH personal research" } });
  const j = (await res.json()) as { status: string; Results?: { series: { data: { year: string; period: string; value: string }[] }[] } };
  if (j.status !== "REQUEST_SUCCEEDED" || !j.Results) throw new Error("BLS indisponible (quota quotidien ?)");
  return j.Results.series[0].data
    .filter((d) => /^M(0[1-9]|1[0-2])$/.test(d.period))
    .map((d) => [`${d.year}-${d.period.slice(1)}-01`, Number(d.value)] as [string, number])
    .filter(([, v]) => Number.isFinite(v))
    .sort((a, b) => a[0].localeCompare(b[0]));
}

async function fetchNyFed(): Promise<[string, number][]> {
  const res = await httpGet("nyfed", "https://markets.newyorkfed.org/api/rates/unsecured/effr/last/250.json");
  const j = (await res.json()) as { refRates: { effectiveDate: string; percentRate: number }[] };
  return j.refRates.map((r) => [r.effectiveDate, r.percentRate] as [string, number]).sort((a, b) => a[0].localeCompare(b[0]));
}

async function fetchYahooYield(symbol: string): Promise<[string, number][]> {
  const q = await fetchYahoo(symbol, "1y");
  if (!q) throw new Error("fournisseur de cours désactivé");
  return q.spark.map(([t, v]) => [new Date(t).toISOString().slice(0, 10), +v.toFixed(3)] as [string, number]);
}

async function fetchFred(id: string, from: string): Promise<[string, number][]> {
  const res = await httpGet("fred", `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${from}`, { headers: { "User-Agent": "Mozilla/5.0 (MONARCH personal research)" }, timeoutMs: 8000, retries: 0 });
  const text = await res.text();
  return text
    .split("\n")
    .slice(1)
    .map((l) => l.split(","))
    .filter(([d, v]) => d && v && v !== "." && v.trim() !== "")
    .map(([d, v]) => [d, Number(v)] as [string, number])
    .filter(([, v]) => Number.isFinite(v));
}

async function fetchEcb(key: string, from: string): Promise<[string, number][]> {
  const [flow, k] = key.split("/");
  const res = await httpGet("ecb", `https://data-api.ecb.europa.eu/service/data/${flow}/${k}?startPeriod=${from.slice(0, 7)}&format=csvdata`, { headers: { "User-Agent": "MONARCH personal research" } });
  const lines = (await res.text()).trim().split("\n");
  const head = lines[0].split(",");
  const iT = head.indexOf("TIME_PERIOD");
  const iV = head.indexOf("OBS_VALUE");
  return lines
    .slice(1)
    .map((l) => l.split(","))
    .filter((c) => c[iV] !== "" && c[iV] !== undefined)
    .map((c) => [c[iT].length === 7 ? `${c[iT]}-01` : c[iT], Number(c[iV])] as [string, number])
    .filter(([, v]) => Number.isFinite(v));
}

/** YoY % from a monthly index, matched on calendar month (no interpolation). */
export function yoyFromIndex(obs: [string, number][]): [string, number][] {
  const m = new Map(obs.map(([d, v]) => [d.slice(0, 7), v]));
  const out: [string, number][] = [];
  for (const [d, v] of obs) {
    const y = `${Number(d.slice(0, 4)) - 1}${d.slice(4, 7)}`;
    const p = m.get(y);
    if (p) out.push([d, +(100 * (v / p - 1)).toFixed(3)]);
  }
  return out;
}

export async function syncMacro(): Promise<{ ok: number; errors: string[] }> {
  const d = db();
  const errors: string[] = [];
  let ok = 0;
  const upSeries = d.prepare(
    `INSERT INTO macro_series (series_id, provider, title, units, frequency, category, source_url, transform, retrieved_at) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(series_id) DO UPDATE SET retrieved_at=excluded.retrieved_at, title=excluded.title, units=excluded.units, provider=excluded.provider, source_url=excluded.source_url`,
  );
  const upObs = d.prepare("INSERT OR REPLACE INTO macro_observations (series_id, date, value) VALUES (?,?,?)");
  await Promise.all(MACRO.map(async (m) => {
    try {
      const from = since(m.transform === "yoy" ? 4 : m.category === "fx" ? 2 : 3);
      let provider: string = m.provider;
      let sourceUrl = m.sourceUrl;
      let obs: [string, number][];
      if (m.provider === "fred") {
        try {
          obs = await fetchFred(m.key, from);
        } catch (e) {
          const fb = FALLBACK[m.key];
          if (!fb) throw e;
          obs = await fb.fetch(from);
          provider = fb.label;
          sourceUrl = fb.url;
        }
      } else obs = await fetchEcb(m.key, from);
      if (m.transform === "yoy") obs = yoyFromIndex(obs);
      if (!obs.length) throw new Error("aucune observation");
      d.transaction(() => {
        upSeries.run(m.id, provider, m.title, m.units, m.frequency, m.category, sourceUrl, m.transform ?? null, nowIso());
        for (const [date, v] of obs) upObs.run(m.id, date, v);
      })();
      ok++;
    } catch (e) {
      errors.push(`${m.title} : ${(e as Error).message}`);
    }
  }));
  return { ok, errors };
}

export function getQuotes(): Quote[] {
  return db().prepare("SELECT * FROM market_quotes").all() as Quote[];
}

export type MacroLatest = MacroDef & { value: number | null; date: string | null; prev: number | null; prevDate: string | null; retrievedAt: string | null; history: [string, number][] };


export function getMacro(): MacroLatest[] {
  const d = db();
  return MACRO.map((m) => {
    const rows = d.prepare("SELECT date, value FROM macro_observations WHERE series_id = ? ORDER BY date DESC LIMIT 400").all(m.id) as { date: string; value: number }[];
    const s = d.prepare("SELECT retrieved_at, provider, source_url FROM macro_series WHERE series_id = ?").get(m.id) as { retrieved_at: string; provider: string; source_url: string } | undefined;
    return {
      ...m,
      provider: s?.provider ?? m.provider,
      sourceUrl: s?.source_url ?? m.sourceUrl,
      value: rows[0]?.value ?? null,
      date: rows[0]?.date ?? null,
      prev: rows[1]?.value ?? null,
      prevDate: rows[1]?.date ?? null,
      retrievedAt: s?.retrieved_at ?? null,
      history: rows.reverse().map((r) => [r.date, r.value] as [string, number]),
    };
  });
}

/** ECB reference rate (currency units per 1 EUR) on or before a date — used for explicit FX conversions. */
export function ecbRate(currency: string, onOrBefore?: string): { rate: number; date: string } | null {
  if (currency === "EUR") return { rate: 1, date: onOrBefore ?? "" };
  const id = `EUR${currency}`;
  const row = db()
    .prepare("SELECT date, value FROM macro_observations WHERE series_id = ? AND date <= ? ORDER BY date DESC LIMIT 1")
    .get(id, onOrBefore ?? "9999-12-31") as { date: string; value: number } | undefined;
  return row ? { rate: row.value, date: row.date } : null;
}
