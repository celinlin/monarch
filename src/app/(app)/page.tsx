import Link from "next/link";
import { ArrowUpRight, Circle } from "lucide-react";
import { requireUser } from "@/lib/server/auth";
import { buildBrief } from "@/lib/server/brief";
import { getMacro, getQuotes, type Quote } from "@/lib/server/providers/market";
import { lastRuns, ensureFreshData } from "@/lib/server/jobs/runner";
import { PUBLIC_DEMO } from "@/lib/demo";
import { db } from "@/lib/server/db";
import { PageHeader, Section, SourceTag, Empty, Badge } from "@/components/ui";
import { Sparkline } from "@/components/charts";
import { SyncButton } from "@/components/SyncButton";
import { AskButton } from "@/components/AskButton";
import { ago, dateFr, price, signedPct } from "@/lib/format";

export const metadata = { title: "Briefing" };

function QuoteCell({ q }: { q: Quote }) {
  const spark = q.spark ? (JSON.parse(q.spark) as [number, number][]).slice(-30).map((p) => p[1]) : [];
  const tone = q.change_pct == null ? "neutral" : q.change_pct >= 0 ? "up" : "down";
  return (
    <Link href={`/markets?s=${encodeURIComponent(q.symbol)}`} className="group flex items-center justify-between gap-3 py-2.5 border-b border-line last:border-0">
      <div className="min-w-0">
        <div className="text-[13.5px] font-medium truncate group-hover:text-accent">{q.name}</div>
        <div className="text-[11.5px] text-ink-3 num">{q.as_of ? new Date(q.as_of).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</div>
      </div>
      <Sparkline points={spark} tone={tone} width={64} height={22} />
      <div className="text-right">
        <div className="num text-[14px]">{price(q.value, q.value != null && q.value < 10 ? 3 : 2)}</div>
        <div className={`num text-[12px] ${tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-ink-3"}`}>{signedPct(q.change_pct)}</div>
      </div>
    </Link>
  );
}

export default async function Home() {
  const user = await requireUser();
  if (PUBLIC_DEMO) await ensureFreshData({ background: true });
  const brief = buildBrief(user.id);
  const quotes = getQuotes();
  const macro = getMacro();
  const runs = lastRuns();
  const byCat = (c: string) => quotes.filter((q) => q.category === c);
  const idxOrder = ["^GSPC", "^IXIC", "^DJI", "^FCHI", "^STOXX50E", "^GDAXI", "^FTSE", "^N225", "^HSI"];
  const indices = idxOrder.map((s) => quotes.find((q) => q.symbol === s)).filter(Boolean) as Quote[];
  const lastQuote = quotes.map((q) => q.retrieved_at).sort().pop();
  const syncing = !quotes.length || runs.some((r) => r.status === "running");
  const today = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const hour = Number(new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "numeric", hour12: false }).format(new Date()));
  const greet = hour < 12 ? "Bonjour" : hour < 18 ? "Bon après-midi" : "Bonsoir";
  const newCount = brief.sections.flatMap((s) => s.items).filter((i) => i.isNew).length;
  const docs = db().prepare("SELECT id, filename, status, doc_type, issuer, created_at FROM documents WHERE user_id=? ORDER BY created_at DESC LIMIT 5").all(user.id) as { id: number; filename: string; status: string; doc_type: string | null; issuer: string | null; created_at: string }[];
  const watch = db().prepare("SELECT c.ticker, c.name FROM watchlist_items w JOIN companies c ON c.id=w.company_id WHERE w.user_id=? ORDER BY w.added_at DESC LIMIT 8").all(user.id) as { ticker: string; name: string }[];

  return (
    <div className="max-w-[1240px] mx-auto">
      <PageHeader
        eyebrow={today}
        title={PUBLIC_DEMO ? <>{greet}.</> : <>{greet}, {user.name}.</>}
        sub={
          <span>
            {user.prev_seen_at && Date.now() - Date.parse(user.prev_seen_at) > 30 * 60e3 ? <>Dernière visite {ago(user.prev_seen_at)}. </> : !user.prev_seen_at ? <>Première visite. </> : null}
            {newCount ? <><span className="text-accent font-medium">{newCount} élément{newCount > 1 ? "s" : ""} nouveau{newCount > 1 ? "x" : ""}</span> depuis.</> : "Rien de nouveau dans vos sources suivies depuis."}
          </span>
        }
        right={<><SyncButton job="all" label="Tout actualiser" /><AskButton q="Que faut-il retenir des marchés aujourd'hui ?" label="Questionner" /></>}
      />

      {/* Index strip */}
      {indices.length ? (
        <div className="-mx-4 lg:mx-0 overflow-x-auto scroll-thin mb-10">
          <div className="flex lg:grid lg:grid-cols-9 gap-px bg-line border-y lg:border border-line lg:rounded-xl overflow-hidden min-w-max lg:min-w-0">
            {indices.map((q) => (
              <Link key={q.symbol} href={`/markets?s=${encodeURIComponent(q.symbol)}`} className="bg-surface px-4 py-3 w-[150px] lg:w-auto hover:bg-surface-2 transition-colors">
                <div className="text-[11.5px] text-ink-3 truncate">{q.name}</div>
                <div className="num text-[16px] mt-0.5">{price(q.value, 0)}</div>
                <div className={`num text-[12px] ${q.change_pct == null ? "text-ink-3" : q.change_pct >= 0 ? "text-up" : "text-down"}`}>{signedPct(q.change_pct)}</div>
              </Link>
            ))}
          </div>
          <div className="mt-2 px-4 lg:px-0"><SourceTag provider="Yahoo Finance (non officiel)" retrievedAt={lastQuote} latency="cours différés ou de clôture — jamais temps réel" /></div>
        </div>
      ) : (
        <div className="mb-10">
          <Empty title={syncing ? "Première synchronisation en cours…" : "Aucune donnée de marché"} action={<SyncButton job="all" label="Synchroniser maintenant" />}>
            Les cours (différés), taux, devises et données macro sont récupérés auprès de leurs sources. Cela prend quelques dizaines de secondes.
          </Empty>
        </div>
      )}

      <div className="grid lg:grid-cols-[1fr_340px] gap-10">
        {/* Daily Intelligence Brief */}
        <div className="min-w-0">
          <div className="flex items-baseline justify-between mb-5">
            <h2 className="display text-[26px]">Daily Intelligence Brief</h2>
            <span className="text-[11.5px] text-ink-3">Composé à {new Date(brief.generatedAt).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })} à partir de données vérifiées</span>
          </div>
          <ol className="space-y-9">
            {brief.sections.map((s, i) => (
              <li key={s.id} className="grid grid-cols-[28px_1fr] gap-x-3">
                <span className="display text-[20px] text-ink-3 leading-7">{i + 1}</span>
                <div className="min-w-0">
                  <h3 className="text-[16px] font-semibold leading-7">{s.question}</h3>
                  {s.items.length ? (
                    <ul className="mt-2 divide-y divide-line">
                      {s.items.map((it, j) => (
                        <li key={j} className="py-2.5 flex gap-3">
                          <Circle size={7} className={`mt-[7px] shrink-0 ${it.tone === "up" ? "fill-up text-up" : it.tone === "down" ? "fill-down text-down" : it.tone === "warn" ? "fill-warn text-warn" : "fill-ink-3 text-ink-3"}`} />
                          <div className="min-w-0 flex-1">
                            <div className="text-[14.5px] leading-snug">
                              {it.href ? <Link href={it.href} className="hover:text-accent">{it.text}</Link> : it.text}
                              {it.isNew && <span className="ml-2 align-middle"><Badge tone="accent">Nouveau</Badge></span>}
                            </div>
                            {it.detail && <div className="text-[12.5px] text-ink-2 mt-0.5">{it.detail}</div>}
                            {it.sources.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-x-3">
                                {it.sources.map((src, k) => (
                                  <SourceTag key={k} provider={src.label} href={src.url} />
                                ))}
                              </div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[13.5px] text-ink-3 mt-1.5">{s.empty}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-8 text-[11.5px] text-ink-3 leading-relaxed">Couverture : {brief.coverage.join(" · ")}. Ce briefing est assemblé de façon déterministe — il n’affirme rien qui ne figure dans les sources citées.</p>
        </div>

        {/* Right rail */}
        <aside className="space-y-9">
          <Section title="Taux & inflation" aside={<Link href="/markets" className="hover:text-ink">Tout voir</Link>}>
            <div>
              {macro.filter((m) => ["US10Y", "US2Y", "EA10Y", "ECBDFR", "EFFR", "USCPI", "EAHICP"].includes(m.id)).map((m) => {
                const stale = m.date && (Date.now() - Date.parse(m.date)) / 86400e3 > (m.frequency.startsWith("Mensuelle") ? 105 : 10);
                return (
                  <a key={m.id} href={m.sourceUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between py-2 border-b border-line last:border-0 hover:text-accent">
                    <div className="min-w-0">
                      <div className="text-[13.5px] truncate">{m.title}</div>
                      <div className="text-[11px] text-ink-3">{m.provider === "fred" ? "FRED" : m.provider === "ecb" ? "BCE" : m.provider.split(" (")[0]} · {m.date ? dateFr(m.date) : "non synchronisé"}{stale && <span className="text-warn"> · ancienne</span>}</div>
                    </div>
                    <div className="text-right num text-[14px]">{m.value != null ? `${price(m.value)} %` : "—"}</div>
                  </a>
                );
              })}
            </div>
          </Section>
          <Section title="Devises · BCE">
            {macro.filter((m) => m.category === "fx").map((m) => (
              <div key={m.id} className="flex items-center justify-between py-2 border-b border-line last:border-0">
                <span className="text-[13.5px]">{m.title}</span>
                <span className="num text-[14px]">{price(m.value, 4)} <span className={`text-[11.5px] ${m.prev != null && m.value != null ? (m.value >= m.prev ? "text-up" : "text-down") : ""}`}>{m.prev != null && m.value != null ? signedPct(m.value / m.prev - 1) : ""}</span></span>
              </div>
            ))}
            <div className="mt-1.5"><SourceTag provider="Taux de référence BCE" asOf={macro.find((m) => m.id === "EURUSD")?.date} latency="publiés vers 16h CET" /></div>
          </Section>
          <Section title="Matières premières & crypto">
            {[...byCat("commodity").slice(0, 4), ...byCat("crypto").slice(0, 2)].map((q) => <QuoteCell key={q.symbol} q={q} />)}
            {!quotes.length && <p className="text-[13px] text-ink-3">Non synchronisé.</p>}
          </Section>
          <Section title="Watchlist" aside={<Link href="/watchlist" className="hover:text-ink">Gérer</Link>}>
            {watch.length ? (
              <div className="flex flex-wrap gap-1.5">{watch.map((w) => <Link key={w.ticker} href={`/companies/${w.ticker}`} className="px-2.5 h-7 rounded-md border border-line bg-surface text-[12.5px] font-mono flex items-center hover:border-accent" title={w.name}>{w.ticker}</Link>)}</div>
            ) : <p className="text-[13px] text-ink-3">Ajoutez des sociétés à suivre depuis leur fiche.</p>}
          </Section>
          <Section title="Documents récents" aside={<Link href="/documents" className="hover:text-ink">Bibliothèque</Link>}>
            {docs.length ? docs.map((d) => (
              <Link key={d.id} href={`/documents/${d.id}`} className="flex items-center justify-between gap-2 py-2 border-b border-line last:border-0 hover:text-accent">
                <span className="text-[13px] truncate">{d.filename}</span>
                <span className="shrink-0 text-[11px] text-ink-3">{d.status === "ready" ? d.issuer ?? d.doc_type ?? "prêt" : d.status}</span>
              </Link>
            )) : <p className="text-[13px] text-ink-3">Aucun document importé.</p>}
          </Section>
          <Link href="/settings#sync" className="flex items-center gap-1 text-[12px] text-ink-3 hover:text-ink">État des synchronisations <ArrowUpRight size={12} /></Link>
        </aside>
      </div>
    </div>
  );
}
