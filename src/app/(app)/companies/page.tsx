import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { PageHeader, Section } from "@/components/ui";
import { CompanySearch } from "@/components/company/CompanySearch";
import { ago } from "@/lib/format";

export const metadata = { title: "Entreprises" };

const FEATURED = [
  { group: "Technologie US", tickers: ["MSFT", "GOOGL", "AMZN", "AAPL", "NVDA", "META"] },
  { group: "Europe cotée aux US (20-F / ADR)", tickers: ["ASML", "SAP", "NVO", "TTE", "SNY", "AZN"] },
  { group: "Finance", tickers: ["JPM", "V", "MA", "BRK-B"] },
];

export default async function Companies() {
  await requireUser();
  const recent = db().prepare("SELECT ticker, name, sic_description, facts_retrieved_at FROM companies ORDER BY facts_retrieved_at DESC LIMIT 18").all() as { ticker: string; name: string; sic_description: string | null; facts_retrieved_at: string | null }[];
  return (
    <div className="max-w-[1100px] mx-auto">
      <PageHeader eyebrow="Company Intelligence" title="Entreprises" sub="Toute société déposant ses comptes à la SEC (≈10 000 émetteurs, dont les sociétés européennes en 20-F). Pour les émetteurs uniquement européens (ex. LVMH), importez leurs rapports dans Documents — l’intégration ESEF est prévue." right={<Link href="/companies/compare?t=MSFT,GOOGL,AMZN" className="inline-flex items-center h-9 px-3 rounded-lg border border-line bg-surface text-[13px] hover:border-line-strong">Comparer des sociétés</Link>} />
      <CompanySearch />
      <div className="grid md:grid-cols-3 gap-8 mt-12">
        {FEATURED.map((f) => (
          <Section key={f.group} title={f.group}>
            <div className="flex flex-wrap gap-1.5">{f.tickers.map((t) => <Link key={t} href={`/companies/${t}`} className="h-8 px-3 rounded-lg border border-line bg-surface font-mono text-[12.5px] flex items-center hover:border-accent">{t}</Link>)}</div>
          </Section>
        ))}
      </div>
      {recent.length > 0 && (
        <Section title="Consultées récemment" className="mt-12">
          <div className="divide-y divide-line border border-line rounded-xl bg-surface">
            {recent.map((c) => (
              <Link key={c.ticker} href={`/companies/${c.ticker}`} className="flex items-center gap-4 px-4 py-2.5 hover:bg-surface-2/60">
                <span className="font-mono text-[12.5px] w-16">{c.ticker}</span>
                <span className="flex-1 truncate text-[14px]">{c.name}</span>
                <span className="hidden md:block text-[12px] text-ink-3 truncate max-w-[260px]">{c.sic_description}</span>
                <span className="text-[11.5px] text-ink-3 w-24 text-right">{ago(c.facts_retrieved_at)}</span>
              </Link>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}
