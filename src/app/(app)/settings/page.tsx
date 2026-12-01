import { requireUser } from "@/lib/server/auth";
import { PUBLIC_DEMO } from "@/lib/demo";
import { PROVIDERS } from "@/lib/server/providers/registry";
import { JOBS, lastRuns } from "@/lib/server/jobs/runner";
import { db } from "@/lib/server/db";
import { PageHeader, Section, Badge } from "@/components/ui";
import { SyncButton } from "@/components/SyncButton";
import { AccountActions } from "@/components/AccountActions";
import { ago, dateFr } from "@/lib/format";
import { logoutAction } from "../../auth-actions";

export const metadata = { title: "Réglages" };

export default async function Settings() {
  const user = await requireUser();
  const runs = lastRuns();
  const errors = db().prepare("SELECT job, status, started_at, message FROM sync_runs WHERE status IN ('error','partial') ORDER BY id DESC LIMIT 10").all() as { job: string; status: string; started_at: string; message: string | null }[];
  const counts = db().prepare("SELECT (SELECT COUNT(*) FROM companies) companies, (SELECT COUNT(*) FROM facts) facts, (SELECT COUNT(*) FROM documents WHERE user_id=?) docs, (SELECT COUNT(*) FROM document_chunks WHERE user_id=?) chunks").get(user.id, user.id) as Record<string, number>;
  return (
    <div className="max-w-[1100px] mx-auto space-y-14">
      <PageHeader eyebrow="Réglages" title="Sources, synchronisations et compte" />

      <Section title="Sources de données" aside="Architecture multi-fournisseurs — ajout ou remplacement sans refonte">
        <div className="divide-y divide-line border border-line rounded-xl bg-surface">
          {PROVIDERS.map((p) => (
            <div key={p.id} className="p-4 grid md:grid-cols-[1fr_160px] gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2"><a href={p.url} target="_blank" rel="noreferrer" className="text-[14.5px] font-medium hover:text-accent">{p.name}</a>{p.official ? <Badge tone="info">source officielle</Badge> : <Badge>tierce</Badge>}</div>
                <div className="text-[12.5px] text-ink-2 mt-1">{p.coverage}</div>
                <div className="text-[12px] text-ink-3 mt-1">Latence : {p.latency}</div>
                <div className="text-[12px] text-ink-3">Licence : {p.licence}</div>
              </div>
              <div className="md:text-right">{p.enabled() ? <Badge tone="up">actif</Badge> : <Badge tone="warn">{p.requiresKey ? `clé ${p.requiresKey} absente` : "désactivé"}</Badge>}</div>
            </div>
          ))}
        </div>
        <p className="text-[12px] text-ink-3 mt-2">Les clés API se configurent côté serveur (variables d’environnement, voir README) et ne sont jamais envoyées au navigateur. Sans clé Anthropic, l’assistant fonctionne en mode recherche déterministe, clairement signalé.</p>
      </Section>

      <Section title="Synchronisations" aside="Fuseau : Europe/Paris">
        <div id="sync" className="overflow-x-auto scroll-thin border border-line rounded-xl bg-surface">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-line text-ink-2"><th className="text-left px-3 py-2 font-medium">Tâche</th><th className="text-left px-3 py-2 font-medium">Fréquence</th><th className="text-left px-3 py-2 font-medium">Dernière exécution</th><th className="text-left px-3 py-2 font-medium">Statut</th><th /></tr></thead>
            <tbody>
              {Object.entries(JOBS).map(([id, j]) => {
                const r = runs.find((x) => x.job === id);
                return (
                  <tr key={id} className="border-b border-line last:border-0 align-top">
                    <td className="px-3 py-2.5"><div>{j.label}</div><div className="text-[11.5px] text-ink-3">{j.describe}</div></td>
                    <td className="px-3 py-2.5 text-ink-2 whitespace-nowrap">{j.atParis ? `chaque jour à ${j.atParis}` : j.everyMinutes >= 1440 ? `${j.everyMinutes / 1440} j` : j.everyMinutes >= 60 ? `${j.everyMinutes / 60} h` : `${j.everyMinutes} min`}</td>
                    <td className="px-3 py-2.5 text-ink-2 whitespace-nowrap">{r ? <span title={dateFr(r.started_at, true)}>{ago(r.started_at)}</span> : "jamais"}{r?.items ? <span className="text-ink-3"> · {r.items}</span> : null}</td>
                    <td className="px-3 py-2.5">{r ? <Badge tone={r.status === "ok" ? "up" : r.status === "running" ? "info" : r.status === "partial" ? "warn" : r.status === "skipped" ? "neutral" : "down"}>{r.status}</Badge> : <Badge>—</Badge>}{r?.message && <div className="text-[11.5px] text-ink-3 mt-1 max-w-sm">{r.message}</div>}</td>
                    <td className="px-3 py-2.5 text-right"><SyncButton job={id} label="Lancer" small /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {errors.length > 0 && (
          <details className="mt-3"><summary className="text-[12.5px] text-ink-2 cursor-pointer">Erreurs et limites récentes des fournisseurs ({errors.length})</summary>
            <ul className="mt-2 space-y-1 text-[12px] text-ink-3">{errors.map((e, i) => <li key={i}>{dateFr(e.started_at, true)} · {e.job} · {e.status} · {e.message}</li>)}</ul>
          </details>
        )}
        <p className="text-[12px] text-ink-3 mt-2">Le planificateur tourne dans le serveur MONARCH : les tâches s’exécutent même sans session ouverte tant que le serveur est démarré. Stockage local : {counts.companies} sociétés, {counts.facts.toLocaleString("fr-FR")} faits XBRL, {counts.docs} documents, {counts.chunks.toLocaleString("fr-FR")} passages indexés.</p>
      </Section>

      {!PUBLIC_DEMO && <Section title="Compte et données personnelles">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="text-[14px]">{user.name} · <span className="text-ink-2">{user.email}</span></div>
          <form action={logoutAction}><button className="h-9 px-3 rounded-lg border border-line bg-surface text-[13px]">Se déconnecter</button></form>
        </div>
        <AccountActions />
      </Section>}
      <p className="text-[11.5px] text-ink-3">MONARCH est un outil d’aide à l’analyse. Il ne fournit pas de conseil en investissement personnalisé et ne garantit aucune performance.</p>
    </div>
  );
}
