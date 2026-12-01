import "server-only";
import { db, nowIso } from "./db";
import { getMacro, getQuotes, type Quote } from "./providers/market";
import { describeFiling } from "./alerts";
import { F } from "./fundamentals/metrics";
import { parisDate } from "./jobs/runner";

/**
 * Daily Intelligence Brief — composed deterministically from stored, sourced
 * data. Every item carries its sources; nothing is written that is not in the
 * database. (An LLM narrative layer may rephrase, never add facts.)
 */
export type BriefSource = { label: string; url?: string; asOf?: string | null; provider: string };
export type BriefItem = { text: string; detail?: string; tone?: "up" | "down" | "neutral" | "warn"; sources: BriefSource[]; at?: string | null; isNew?: boolean; href?: string };
export type BriefSection = { id: string; question: string; items: BriefItem[]; empty: string };
export type Brief = { date: string; generatedAt: string; sections: BriefSection[]; coverage: string[] };

const pct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toLocaleString("fr-FR", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} %`;
const num = (x: number, d = 2) => x.toLocaleString("fr-FR", { maximumFractionDigits: d, minimumFractionDigits: d });

function zScore(q: Quote): number | null {
  if (!q.spark || q.change_pct == null) return null;
  const pts = JSON.parse(q.spark) as [number, number][];
  const rets: number[] = [];
  for (let i = 1; i < pts.length - 1; i++) rets.push(pts[i][1] / pts[i - 1][1] - 1);
  const sd = F.stdev(rets);
  return sd ? q.change_pct / sd : null;
}

const qSource = (q: Quote): BriefSource => ({ label: `${q.name} — Yahoo Finance (différé)`, url: q.source_url ?? undefined, asOf: q.as_of, provider: "yahoo" });

export function buildBrief(userId: number): Brief {
  const d = db();
  const user = d.prepare("SELECT prev_seen_at FROM users WHERE id = ?").get(userId) as { prev_seen_at: string | null } | undefined;
  const since = user?.prev_seen_at ?? new Date(Date.now() - 3 * 86400e3).toISOString();
  const quotes = getQuotes();
  const macro = getMacro();
  const sections: BriefSection[] = [];
  const isNew = (at?: string | null) => !!at && at > since;

  // 1. Markets
  const idx = quotes.filter((q) => q.category === "index" && q.change_pct != null).sort((a, b) => Math.abs(b.change_pct!) - Math.abs(a.change_pct!));
  const items1: BriefItem[] = idx.slice(0, 6).map((q) => ({
    text: `${q.name} ${pct(q.change_pct!)} à ${num(q.value!)}`,
    detail: `Variation vs clôture précédente (${num(q.prev_close!)}). Dernière cotation : ${q.as_of ? new Date(q.as_of).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "?"}.`,
    tone: q.change_pct! > 0 ? "up" : q.change_pct! < 0 ? "down" : "neutral",
    sources: [qSource(q)],
    at: q.as_of,
  }));
  const vix = quotes.find((q) => q.symbol === "^VIX");
  if (vix?.value != null) items1.push({ text: `VIX à ${num(vix.value)}${vix.change_pct != null ? ` (${pct(vix.change_pct)})` : ""}`, detail: "Volatilité implicite à 30 jours du S&P 500.", tone: "neutral", sources: [qSource(vix)], at: vix.as_of });
  for (const id of ["US10Y", "EA10Y"]) {
    const m = macro.find((x) => x.id === id);
    if (m?.value != null && m.prev != null) {
      const bp = Math.round((m.value - m.prev) * 100);
      items1.push({ text: `${m.title} : ${num(m.value)} % (${bp >= 0 ? "+" : "−"}${Math.abs(bp)} pb)`, detail: `Observation du ${m.date}, précédente le ${m.prevDate}.`, tone: "neutral", sources: [{ label: m.title, url: m.sourceUrl, asOf: m.date, provider: m.provider }], at: m.date });
    }
  }
  sections.push({ id: "markets", question: "Que s'est-il passé sur les marchés ?", items: items1, empty: "Aucune donnée de marché synchronisée. Lancez la synchronisation depuis Réglages." });

  // watchlist filings
  const wl = d
    .prepare(
      `SELECT f.*, c.ticker, c.name FROM filings f JOIN watchlist_items w ON w.company_id = f.company_id AND w.user_id = ? JOIN companies c ON c.id = f.company_id
       WHERE f.filing_date >= date('now', '-10 days') ORDER BY f.filing_date DESC`,
    )
    .all(userId) as { accession: string; form: string; filing_date: string; items: string | null; url: string; ticker: string; name: string }[];
  const results = wl.filter((f) => ["10-K", "10-Q", "20-F", "40-F"].includes(f.form) || (f.form === "8-K" && (f.items ?? "").includes("2.02")) || f.form === "6-K");
  sections.push({
    id: "results",
    question: "Quelles entreprises ont publié des résultats importants ?",
    items: results.map((f) => ({ text: `${f.ticker} — ${describeFiling(f.form, f.items)}`, detail: `${f.name}, déposé le ${f.filing_date}.`, sources: [{ label: `SEC EDGAR ${f.form} ${f.accession}`, url: f.url, asOf: f.filing_date, provider: "sec" }], at: f.filing_date, isNew: isNew(f.filing_date), href: `/companies/${f.ticker}` })),
    empty: "Aucune publication de résultats des sociétés de votre watchlist sur 10 jours (source : SEC EDGAR). Les émetteurs non SEC nécessitent l'import de leurs documents.",
  });
  const events = wl.filter((f) => f.form === "8-K" && /(1\.01|2\.01|5\.02|8\.01)/.test(f.items ?? ""));
  sections.push({
    id: "announcements",
    question: "Quelles annonces peuvent influencer les valorisations ?",
    items: events.map((f) => ({ text: `${f.ticker} — ${describeFiling(f.form, f.items)}`, detail: `Items déclarés : ${f.items}. Déposé le ${f.filing_date}.`, tone: "warn", sources: [{ label: `SEC EDGAR 8-K ${f.accession}`, url: f.url, asOf: f.filing_date, provider: "sec" }], at: f.filing_date, isNew: isNew(f.filing_date), href: `/companies/${f.ticker}` })),
    empty: "Aucun 8-K significatif (accord, acquisition, dirigeants) pour la watchlist sur 10 jours. Flux d'actualités sous licence non connecté.",
  });

  // 4. Sectors with unusual moves (|z| >= 2 vs 3-month daily volatility)
  const sect = quotes
    .filter((q) => q.category === "sector")
    .map((q) => ({ q, z: zScore(q) }))
    .filter((x) => x.z != null)
    .sort((a, b) => Math.abs(b.z!) - Math.abs(a.z!));
  const unusual = sect.filter((x) => Math.abs(x.z!) >= 2);
  sections.push({
    id: "sectors",
    question: "Quels secteurs présentent des mouvements inhabituels ?",
    items: (unusual.length ? unusual : sect.slice(0, 3)).map(({ q, z }) => ({
      text: `${q.name} ${pct(q.change_pct!)} — ${Math.abs(z!).toFixed(1)} écart-type${Math.abs(z!) >= 2 ? "s (inhabituel)" : ""}`,
      detail: "Score calculé : variation du jour / écart-type des variations quotidiennes sur ~3 mois. Proxy : ETF sectoriels US SPDR.",
      tone: Math.abs(z!) >= 2 ? "warn" : "neutral",
      sources: [qSource(q)],
      at: q.as_of,
    })),
    empty: "Données sectorielles indisponibles.",
  });
  if (!unusual.length && sect.length) sections[sections.length - 1].items.unshift({ text: "Aucun mouvement sectoriel au-delà de 2 écarts-types. Plus fortes variations relatives :", sources: [], tone: "neutral" });

  // 5. Watchlist
  const alerts = d.prepare("SELECT a.*, c.ticker FROM alert_events a LEFT JOIN companies c ON c.id=a.company_id WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 12").all(userId) as { title: string; body: string | null; source_url: string | null; created_at: string; ticker: string | null; kind: string }[];
  const wlCount = (d.prepare("SELECT COUNT(*) n FROM watchlist_items WHERE user_id=?").get(userId) as { n: number }).n;
  sections.push({
    id: "watchlist",
    question: "Quelles nouvelles concernent ma watchlist ?",
    items: alerts.map((a) => ({ text: a.title, detail: a.body ?? undefined, sources: a.source_url ? [{ label: a.kind === "filing" ? "SEC EDGAR" : "Calcul MONARCH", url: a.source_url, asOf: a.created_at, provider: a.kind === "filing" ? "sec" : "monarch" }] : [], at: a.created_at, isNew: isNew(a.created_at), href: a.ticker ? `/companies/${a.ticker}` : undefined })),
    empty: wlCount ? "Rien de nouveau sur vos sociétés suivies." : "Votre watchlist est vide — ajoutez des sociétés depuis leur fiche.",
  });

  // 6. Economic data
  const items6: BriefItem[] = macro
    .filter((m) => ["inflation", "labour"].includes(m.category) || m.id === "ECBDFR" || m.id === "EFFR")
    .filter((m) => m.value != null)
    .map((m) => {
      const ageDays = m.date ? (Date.now() - Date.parse(m.date)) / 86400e3 : 999;
      const stale = m.frequency.startsWith("Mensuelle") ? ageDays > 105 : ageDays > 10;
      return {
        text: `${m.title} : ${num(m.value!)} ${m.units === "%" ? "%" : m.units}`,
        detail: `Dernière observation : ${m.date}${m.prev != null ? ` (précédente ${num(m.prev)})` : ""}.${stale ? " ⚠ Série non mise à jour récemment par la source." : ""}`,
        tone: stale ? ("warn" as const) : ("neutral" as const),
        sources: [{ label: m.title, url: m.sourceUrl, asOf: m.date, provider: m.provider }],
        at: m.retrievedAt,
        isNew: isNew(m.retrievedAt) && !!m.date && m.date > since.slice(0, 10),
      };
    });
  sections.push({ id: "economy", question: "Quels événements économiques dois-je surveiller ?", items: items6, empty: "Données macro non synchronisées." });

  // 7. Changes deserving a deeper look (statistical anomalies on tracked instruments)
  const anomalies = quotes
    .filter((q) => q.category !== "sector")
    .map((q) => ({ q, z: zScore(q) }))
    .filter((x) => x.z != null && Math.abs(x.z) >= 2.5)
    .sort((a, b) => Math.abs(b.z!) - Math.abs(a.z!));
  const metricAlerts = alerts.filter((a) => a.kind === "metric" || a.kind === "criterion");
  sections.push({
    id: "investigate",
    question: "Quels changements méritent une analyse approfondie ?",
    items: [
      ...anomalies.map(({ q, z }) => ({ text: `${q.name} : mouvement de ${Math.abs(z!).toFixed(1)} écarts-types (${pct(q.change_pct!)})`, detail: "Anomalie statistique par rapport à la volatilité récente — à expliquer avant d'interpréter.", tone: "warn" as const, sources: [qSource(q)], at: q.as_of })),
      ...metricAlerts.map((a) => ({ text: a.title, detail: a.body ?? undefined, tone: "warn" as const, sources: a.source_url ? [{ label: "Calcul MONARCH (données SEC)", url: a.source_url, provider: "monarch" }] : [], at: a.created_at, href: a.ticker ? `/companies/${a.ticker}` : undefined })),
    ],
    empty: "Aucune anomalie statistique (> 2,5 écarts-types) ni alerte de métrique.",
  });

  const coverage = [
    "Cours : Yahoo Finance (différé, non officiel)",
    "Taux / inflation : FRED, BCE",
    "Publications : SEC EDGAR",
    "Actualités et calendrier de résultats : non connectés (fournisseur sous licence requis)",
  ];
  return { date: parisDate(), generatedAt: nowIso(), sections, coverage };
}

export async function generateBriefsForAllUsers() {
  const d = db();
  const users = d.prepare("SELECT id FROM users").all() as { id: number }[];
  for (const u of users) {
    const b = buildBrief(u.id);
    d.prepare("INSERT OR REPLACE INTO briefs (user_id, date, content, generated_at) VALUES (?,?,?,?)").run(u.id, b.date, JSON.stringify(b), b.generatedAt);
  }
  return users.length;
}
