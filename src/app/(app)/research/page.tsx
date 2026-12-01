import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { PUBLIC_DEMO } from "@/lib/demo";
import { db } from "@/lib/server/db";
import { PageHeader, Section } from "@/components/ui";
import { JournalPanel, type JournalEntry } from "@/components/journal/JournalPanel";
import { ago } from "@/lib/format";

export const metadata = { title: "Journal de recherche" };

export default async function Research() {
  const user = await requireUser();
  const d = db();
  if (PUBLIC_DEMO)
    return (
      <div className="max-w-[760px] mx-auto">
        <PageHeader eyebrow="Démo publique" title="Journal de recherche" sub="Cet espace est personnel : il est disponible dans votre propre instance MONARCH (connexion sécurisée, données isolées), pas dans la démo publique en lecture seule." />
        <Link href="/companies" className="inline-flex h-9 px-3 rounded-lg bg-ink text-bg text-[13px] items-center">Explorer les entreprises</Link>
      </div>
    );
  const entries = d.prepare("SELECT j.*, c.ticker FROM journal_entries j LEFT JOIN companies c ON c.id = j.company_id WHERE j.user_id=? ORDER BY j.created_at DESC LIMIT 500").all(user.id) as JournalEntry[];
  const byCompany = d.prepare("SELECT c.ticker, c.name, COUNT(*) n, SUM(j.status='confirmed') ok, SUM(j.status='invalidated') ko, MAX(j.updated_at) last FROM journal_entries j JOIN companies c ON c.id=j.company_id WHERE j.user_id=? GROUP BY c.id ORDER BY last DESC").all(user.id) as { ticker: string; name: string; n: number; ok: number; ko: number; last: string }[];
  const answers = d.prepare("SELECT id, question, mode, created_at FROM ai_answers WHERE user_id=? ORDER BY created_at DESC LIMIT 15").all(user.id) as { id: number; question: string; mode: string; created_at: string }[];
  return (
    <div className="max-w-[1240px] mx-auto">
      <PageHeader eyebrow="Research Journal" title="Journal de recherche" sub="Hypothèses, arguments, risques et questions — datés, révisables, et confrontés plus tard à la réalité." />
      {byCompany.length > 0 && (
        <Section title="Par société" className="mb-10">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {byCompany.map((c) => (
              <Link key={c.ticker} href={`/companies/${c.ticker}`} className="rounded-xl border border-line bg-surface p-3 hover:border-line-strong">
                <div className="font-mono text-[12.5px]">{c.ticker}</div>
                <div className="text-[13.5px] truncate">{c.name}</div>
                <div className="text-[11.5px] text-ink-3 mt-1">{c.n} entrée(s) · <span className="text-up">{c.ok} confirmée(s)</span> · <span className="text-down">{c.ko} invalidée(s)</span> · {ago(c.last)}</div>
              </Link>
            ))}
          </div>
        </Section>
      )}
      <JournalPanel companyId={null} entries={entries} showCompany />
      {answers.length > 0 && (
        <Section title="Historique des analyses IA" className="mt-12">
          <ul className="divide-y divide-line">{answers.map((a) => <li key={a.id} className="py-2 flex justify-between gap-3 text-[13.5px]"><span className="truncate">{a.question}</span><span className="text-[11.5px] text-ink-3 shrink-0">{a.mode === "llm" ? "synthèse IA" : "recherche"} · {ago(a.created_at)}</span></li>)}</ul>
        </Section>
      )}
    </div>
  );
}
