import "server-only";
import { db, nowIso } from "../db";
import { httpGet, secUserAgent } from "./http";
import { ALL_CONCEPTS } from "../fundamentals/concepts";

const H = () => ({ "User-Agent": secUserAgent(), Accept: "application/json" });
const pad = (cik: string | number) => String(cik).padStart(10, "0");

export const secFilingUrl = (cik: string | number, accession: string, doc?: string) => {
  const base = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}`;
  return doc ? `${base}/${doc}` : `${base}/${accession}-index.htm`;
};

/** Refresh the SEC ticker directory (≈10k listed issuers). */
export async function syncTickerDirectory(): Promise<number> {
  const res = await httpGet("sec", "https://www.sec.gov/files/company_tickers_exchange.json", { headers: H() });
  const json = (await res.json()) as { fields: string[]; data: [number, string, string, string][] };
  const d = db();
  const ins = d.prepare("INSERT OR REPLACE INTO ticker_directory (ticker, cik, name, exchange) VALUES (?, ?, ?, ?)");
  d.transaction(() => {
    for (const [cik, name, ticker, exchange] of json.data) {
      if (ticker) ins.run(ticker.toUpperCase(), pad(cik), name, exchange ?? null);
    }
  })();
  return json.data.length;
}

export function ensureTickerDirectory() {
  const n = (db().prepare("SELECT COUNT(*) n FROM ticker_directory").get() as { n: number }).n;
  return n > 0 ? Promise.resolve(n) : syncTickerDirectory();
}

type Submissions = {
  cik: string;
  name: string;
  tickers: string[];
  exchanges: string[];
  sic: string;
  sicDescription: string;
  fiscalYearEnd: string;
  stateOfIncorporation: string;
  website?: string;
  description?: string;
  addresses?: { business?: { country?: string; countryCode?: string; stateOrCountryDescription?: string } };
  filings: {
    recent: {
      accessionNumber: string[];
      filingDate: string[];
      reportDate: string[];
      form: string[];
      primaryDocument: string[];
      primaryDocDescription: string[];
      items: string[];
    };
  };
};

/** Creates/updates company profile + recent filings. Returns company id. */
export async function syncCompanyProfile(cik: string): Promise<number> {
  const res = await httpGet("sec", `https://data.sec.gov/submissions/CIK${pad(cik)}.json`, { headers: H() });
  const s = (await res.json()) as Submissions;
  const d = db();
  const existing = d.prepare("SELECT id FROM companies WHERE cik = ?").get(pad(cik)) as { id: number } | undefined;
  const dirTicker = d.prepare("SELECT ticker FROM ticker_directory WHERE cik = ? ORDER BY length(ticker) LIMIT 1").get(pad(cik)) as
    | { ticker: string }
    | undefined;
  const ticker = (s.tickers?.[0] ?? dirTicker?.ticker ?? pad(cik)).toUpperCase();
  const country =
    s.addresses?.business?.country ?? s.addresses?.business?.stateOrCountryDescription ?? null;
  const vals = [
    ticker,
    s.name,
    s.exchanges?.[0] ?? null,
    s.sic || null,
    s.sicDescription || null,
    country,
    s.stateOfIncorporation || null,
    s.fiscalYearEnd || null,
    s.website || null,
  ];
  let id: number;
  if (existing) {
    d.prepare(
      `UPDATE companies SET ticker=?, name=?, exchange=?, sic=?, sic_description=?, country=?, state_of_incorporation=?, fiscal_year_end=?, website=?, filings_retrieved_at=? WHERE id=?`,
    ).run(...vals, nowIso(), existing.id);
    id = existing.id;
  } else {
    id = Number(
      d
        .prepare(
          `INSERT INTO companies (ticker, name, exchange, sic, sic_description, country, state_of_incorporation, fiscal_year_end, website, filings_retrieved_at, cik, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(...vals, nowIso(), pad(cik), nowIso()).lastInsertRowid,
    );
  }
  const r = s.filings.recent;
  const ins = d.prepare(
    `INSERT OR REPLACE INTO filings (accession, company_id, form, filing_date, report_date, primary_document, description, items, url)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  d.transaction(() => {
    const n = r.accessionNumber.length; // "recent" = up to ~1000 filings
    for (let i = 0; i < n; i++) {
      ins.run(
        r.accessionNumber[i],
        id,
        r.form[i],
        r.filingDate[i],
        r.reportDate[i] || null,
        r.primaryDocument[i] || null,
        r.primaryDocDescription[i] || null,
        r.items[i] || null,
        secFilingUrl(cik, r.accessionNumber[i], r.primaryDocument[i] || undefined),
      );
    }
  })();
  return id;
}

type FactUnit = { start?: string; end: string; val: number; accn: string; fy?: number; fp?: string; form?: string; filed: string; frame?: string };
type CompanyFacts = { facts: Record<string, Record<string, { label?: string; units: Record<string, FactUnit[]> }>> };

/** Downloads XBRL companyfacts and stores the concepts MONARCH maps (raw, unaltered). */
export async function syncCompanyFacts(companyId: number): Promise<number> {
  const d = db();
  const c = d.prepare("SELECT cik FROM companies WHERE id = ?").get(companyId) as { cik: string };
  const res = await httpGet("sec", `https://data.sec.gov/api/xbrl/companyfacts/CIK${pad(c.cik)}.json`, {
    headers: H(),
    timeoutMs: 45000,
  });
  const json = (await res.json()) as CompanyFacts;
  const wanted = new Set(ALL_CONCEPTS);
  let n = 0;
  const taxCount: Record<string, number> = {};
  const curCount: Record<string, number> = {};
  const ins = d.prepare(
    `INSERT INTO facts (company_id, taxonomy, concept, label, unit, value, period_start, period_end, fy, fp, form, accession, filed, frame)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  d.transaction(() => {
    d.prepare("DELETE FROM facts WHERE company_id = ?").run(companyId);
    for (const [tax, concepts] of Object.entries(json.facts ?? {})) {
      for (const [concept, body] of Object.entries(concepts)) {
        const key = `${tax}:${concept}`;
        if (!wanted.has(key)) continue;
        for (const [unit, arr] of Object.entries(body.units)) {
          for (const f of arr) {
            ins.run(companyId, tax, concept, body.label ?? null, unit, f.val, f.start ?? null, f.end, f.fy ?? null, f.fp ?? null, f.form ?? null, f.accn, f.filed, f.frame ?? null);
            n++;
            if (tax !== "dei") taxCount[tax] = (taxCount[tax] ?? 0) + 1;
            if (/^[A-Z]{3}$/.test(unit)) curCount[unit] = (curCount[unit] ?? 0) + 1;
          }
        }
      }
    }
    const taxonomy = Object.entries(taxCount).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const currency = Object.entries(curCount).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    d.prepare("UPDATE companies SET taxonomy=?, reporting_currency=?, facts_retrieved_at=? WHERE id=?").run(taxonomy, currency, nowIso(), companyId);
  })();
  return n;
}

export function searchDirectory(q: string, limit = 12) {
  const t = q.trim().toUpperCase();
  if (!t) return [];
  return db()
    .prepare(
      `SELECT d.ticker, d.cik, d.name, d.exchange, c.id AS company_id
       FROM ticker_directory d LEFT JOIN companies c ON c.cik = d.cik
       WHERE d.ticker = ? OR d.ticker LIKE ? OR upper(d.name) LIKE ?
       ORDER BY (d.ticker = ?) DESC, (d.ticker LIKE ?) DESC, length(d.ticker), d.name
       LIMIT ?`,
    )
    .all(t, `${t}%`, `%${t}%`, t, `${t}%`, limit) as { ticker: string; cik: string; name: string; exchange: string | null; company_id: number | null }[];
}

/** Resolve ticker → company id, loading profile + facts from SEC on first access. */
export async function ensureCompany(ticker: string, { refreshAfterHours = 24 } = {}): Promise<number | null> {
  await ensureTickerDirectory();
  const d = db();
  const T = ticker.toUpperCase();
  let row = d.prepare("SELECT id, facts_retrieved_at FROM companies WHERE ticker = ?").get(T) as
    | { id: number; facts_retrieved_at: string | null }
    | undefined;
  if (!row) {
    const dir = d.prepare("SELECT cik FROM ticker_directory WHERE ticker = ?").get(T) as { cik: string } | undefined;
    if (!dir) return null;
    const byCik = d.prepare("SELECT id, facts_retrieved_at FROM companies WHERE cik = ?").get(dir.cik) as typeof row;
    if (byCik) row = byCik;
    else {
      const id = await syncCompanyProfile(dir.cik);
      row = { id, facts_retrieved_at: null };
    }
  }
  const stale = !row.facts_retrieved_at || Date.now() - Date.parse(row.facts_retrieved_at) > refreshAfterHours * 3600e3;
  if (stale) {
    try {
      if (row.facts_retrieved_at) {
        const cik = (d.prepare("SELECT cik FROM companies WHERE id=?").get(row.id) as { cik: string }).cik;
        await syncCompanyProfile(cik);
      }
      await syncCompanyFacts(row.id);
    } catch (e) {
      // Keep serving the last stored version if refresh fails; surfaced via sync status.
      if (!row.facts_retrieved_at) throw e;
    }
  }
  return row.id;
}
