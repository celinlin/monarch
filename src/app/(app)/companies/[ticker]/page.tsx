import { notFound } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { loadCompany, filingsFor, fundamentals, sectorRelevance } from "@/lib/server/fundamentals/service";
import { allGranularities, metricCatalog, valuation } from "@/lib/server/fundamentals/view";
import { describeFiling } from "@/lib/server/alerts";
import { CompanyWorkspace } from "@/components/company/CompanyWorkspace";
import { AssistantScopeSetter } from "@/components/Shell";
import { Empty } from "@/components/ui";

export async function generateMetadata({ params }: { params: Promise<{ ticker: string }> }) {
  return { title: decodeURIComponent((await params).ticker).toUpperCase() };
}

export default async function CompanyPage({ params }: { params: Promise<{ ticker: string }> }) {
  const user = await requireUser();
  const ticker = decodeURIComponent((await params).ticker).toUpperCase();
  let company;
  try {
    company = await loadCompany(ticker);
  } catch (e) {
    return (
      <Empty title={`Impossible de charger ${ticker}`}>
        La source SEC EDGAR n’a pas répondu : {(e as Error).message}. Réessayez dans un instant ; les données déjà stockées restent consultables.
      </Empty>
    );
  }
  if (!company) notFound();
  const f = fundamentals(company);
  const [val] = await Promise.all([valuation(company)]);
  const filings = filingsFor(company.id, 80).map((x) => ({ ...x, label: describeFiling(x.form, x.items) }));
  const d = db();
  const watch = d.prepare("SELECT thesis_group, note FROM watchlist_items WHERE user_id=? AND company_id=?").get(user.id, company.id) as { thesis_group: string; note: string | null } | undefined;
  const docs = d.prepare("SELECT id, filename, doc_type, fiscal_year, status, page_count, created_at FROM documents WHERE user_id=? AND company_id=? ORDER BY fiscal_year DESC, created_at DESC").all(user.id, company.id) as { id: number; filename: string; doc_type: string | null; fiscal_year: number | null; status: string; page_count: number | null; created_at: string }[];
  const journal = d.prepare("SELECT id, kind, title, body, status, review_at, created_at, updated_at FROM journal_entries WHERE user_id=? AND company_id=? ORDER BY created_at DESC").all(user.id, company.id) as { id: number; kind: string; title: string; body: string; status: string; review_at: string | null; created_at: string; updated_at: string }[];
  const rel = sectorRelevance(company.sic);
  return (
    <>
      <AssistantScopeSetter scope={{ ticker: company.ticker, companyName: company.name }} />
      <CompanyWorkspace
        company={company}
        series={allGranularities(company)}
        catalog={metricCatalog()}
        coverage={f.coverage}
        valuation={val}
        filings={filings}
        watch={watch ?? null}
        documents={docs}
        journal={journal}
        relevance={rel}
      />
    </>
  );
}
