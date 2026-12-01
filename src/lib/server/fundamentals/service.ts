import "server-only";
import { db } from "../db";
import { normalizeFacts, type FactRow, type Granularity, type NormalizedFundamentals, type Point, type SeriesMap } from "./normalize";
import { computeDerived, sectorRelevance } from "./metrics";
import { ensureCompany } from "../providers/sec";

export type CompanyRow = {
  id: number;
  cik: string;
  ticker: string;
  name: string;
  exchange: string | null;
  sic: string | null;
  sic_description: string | null;
  country: string | null;
  state_of_incorporation: string | null;
  fiscal_year_end: string | null;
  taxonomy: string | null;
  reporting_currency: string | null;
  website: string | null;
  facts_retrieved_at: string | null;
  filings_retrieved_at: string | null;
};

export function getCompany(idOrTicker: number | string): CompanyRow | undefined {
  const d = db();
  return (typeof idOrTicker === "number"
    ? d.prepare("SELECT * FROM companies WHERE id = ?").get(idOrTicker)
    : d.prepare("SELECT * FROM companies WHERE ticker = ?").get(idOrTicker.toUpperCase())) as CompanyRow | undefined;
}

const cache = new Map<string, { at: string; data: NormalizedFundamentals }>();

export function fundamentals(company: CompanyRow): NormalizedFundamentals {
  const key = String(company.id);
  const hit = cache.get(key);
  if (hit && hit.at === company.facts_retrieved_at) return hit.data;
  const facts = db()
    .prepare("SELECT taxonomy, concept, unit, value, period_start, period_end, form, accession, filed, fp FROM facts WHERE company_id = ?")
    .all(company.id) as FactRow[];
  const data = normalizeFacts(facts, { cik: company.cik, currency: company.reporting_currency, fyeMMDD: company.fiscal_year_end ?? "1231" });
  cache.set(key, { at: company.facts_retrieved_at ?? "", data });
  return data;
}

export function seriesFor(company: CompanyRow, g: Granularity): SeriesMap {
  const f = fundamentals(company);
  return computeDerived(g === "annual" ? f.annual : g === "quarterly" ? f.quarterly : f.ttm, g);
}

export async function loadCompany(ticker: string) {
  const id = await ensureCompany(ticker);
  if (!id) return null;
  return getCompany(id)!;
}

export function filingsFor(companyId: number, limit = 60) {
  return db()
    .prepare(
      `SELECT * FROM filings WHERE company_id = ?
         AND form IN ('10-K','10-K/A','10-Q','10-Q/A','20-F','20-F/A','40-F','6-K','8-K','8-K/A','DEF 14A','S-1','424B4','SC 13D','SC 13G')
       ORDER BY filing_date DESC LIMIT ?`,
    )
    .all(companyId, limit) as {
    accession: string;
    form: string;
    filing_date: string;
    report_date: string | null;
    primary_document: string | null;
    description: string | null;
    items: string | null;
    url: string;
  }[];
}

export { sectorRelevance };
export type { Point, SeriesMap, Granularity };
