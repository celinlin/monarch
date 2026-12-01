import { requireUser } from "@/lib/server/auth";
import { getMacro, getQuotes } from "@/lib/server/providers/market";
import { lastRuns, ensureFreshData } from "@/lib/server/jobs/runner";
import { PUBLIC_DEMO } from "@/lib/demo";
import { PageHeader, Section, SourceTag, Empty } from "@/components/ui";
import { SyncButton } from "@/components/SyncButton";
import { MarketsView } from "@/components/markets/MarketsView";

export const metadata = { title: "Marchés" };

export default async function Markets({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  await requireUser();
  if (PUBLIC_DEMO) await ensureFreshData({ background: true });
  const { s } = await searchParams;
  const quotes = getQuotes();
  const macro = getMacro();
  const runs = lastRuns();
  const q = runs.find((r) => r.job === "market_quotes");
  const m = runs.find((r) => r.job === "macro");
  return (
    <div className="max-w-[1240px] mx-auto">
      <PageHeader eyebrow="Market Overview" title="Marchés" sub="Indices, taux, devises, matières premières et cryptoactifs — chaque valeur indique sa source, sa date d’observation et sa latence." right={<SyncButton job="all" />} />
      {!quotes.length && !macro.some((x) => x.value != null) ? (
        <Empty title="Aucune donnée synchronisée" action={<SyncButton job="all" label="Synchroniser maintenant" />}>La première synchronisation récupère environ 50 séries auprès de Yahoo Finance (différé), FRED et la BCE.</Empty>
      ) : (
        <MarketsView quotes={quotes} macro={macro} initial={s ?? "^GSPC"} />
      )}
      <div className="mt-12 grid md:grid-cols-2 gap-8">
        <Section title="Calendrier des résultats et actualités">
          <p className="text-[13.5px] text-ink-2 leading-relaxed">Non connectés : ces flux nécessitent un fournisseur sous licence (ex. Financial Modeling Prep pour le calendrier et les estimations, un agrégateur d’actualités autorisé). MONARCH n’affiche pas de données de substitution. En attendant, les publications réelles des sociétés suivies (10-K, 10-Q, 8-K résultats) apparaissent dans le briefing et les alertes, depuis SEC EDGAR.</p>
        </Section>
        <Section title="État des sources">
          <div className="space-y-1.5 text-[12.5px]">
            <div className="flex justify-between"><span>Cours (Yahoo, différé)</span><span className={q?.status === "ok" ? "text-up" : "text-warn"}>{q ? `${q.status} · ${q.items} séries` : "jamais"}</span></div>
            <div className="flex justify-between"><span>Macro & devises (FRED, BCE)</span><span className={m?.status === "ok" ? "text-up" : "text-warn"}>{m ? `${m.status} · ${m.items} séries` : "jamais"}</span></div>
            {q?.message && <div className="text-ink-3">{q.message}</div>}
            {m?.message && <div className="text-ink-3">{m.message}</div>}
            <SourceTag provider="Détails dans Réglages → Synchronisations" />
          </div>
        </Section>
      </div>
    </div>
  );
}
