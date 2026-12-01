import "server-only";
import { db, nowIso } from "../db";
import { syncMacro, syncMarketQuotes } from "../providers/market";
import { syncCompanyFacts, syncCompanyProfile, syncTickerDirectory } from "../providers/sec";
import { checkWatchlistAlerts } from "../alerts";
import { generateBriefsForAllUsers } from "../brief";

export type JobId = "market_quotes" | "macro" | "sec_directory" | "watchlist_filings" | "watchlist_facts" | "documents" | "daily_brief";

export const JOBS: Record<JobId, { label: string; provider: string; everyMinutes: number; atParis?: string; describe: string }> = {
  market_quotes: { label: "Cours de marché", provider: "yahoo", everyMinutes: 15, describe: "Indices, matières premières, cryptoactifs (différé)." },
  macro: { label: "Taux, inflation, devises", provider: "fred+ecb", everyMinutes: 180, describe: "FRED et BCE : rendements, taux directeurs, CPI/HICP, taux de change de référence." },
  sec_directory: { label: "Annuaire des émetteurs SEC", provider: "sec", everyMinutes: 7 * 24 * 60, describe: "Liste des tickers et CIK." },
  watchlist_filings: { label: "Nouvelles publications (watchlist)", provider: "sec", everyMinutes: 60, describe: "Détecte les 10-K, 10-Q, 20-F, 6-K, 8-K des sociétés suivies et prépare les alertes." },
  watchlist_facts: { label: "Données financières (watchlist)", provider: "sec", everyMinutes: 12 * 60, describe: "Recharge les faits XBRL et recalcule les métriques ; alertes de variation." },
  documents: { label: "File de traitement des documents", provider: "local", everyMinutes: 1, describe: "Analyse des documents importés en attente." },
  daily_brief: { label: "Briefing quotidien", provider: "local", everyMinutes: 24 * 60, atParis: "07:00", describe: "Génère le briefing à partir des données vérifiées." },
};

const running = new Set<JobId>();

export async function runJob(job: JobId): Promise<{ status: string; message: string }> {
  if (running.has(job)) return { status: "skipped", message: "Déjà en cours" };
  running.add(job);
  const d = db();
  const id = Number(
    d.prepare("INSERT INTO sync_runs (job, provider, status, started_at) VALUES (?,?,?,?)").run(job, JOBS[job].provider, "running", nowIso()).lastInsertRowid,
  );
  let status = "ok";
  let message = "";
  let items = 0;
  try {
    switch (job) {
      case "market_quotes": {
        const r = await syncMarketQuotes();
        items = r.ok;
        status = r.errors.length ? (r.ok ? "partial" : "error") : "ok";
        message = r.errors.slice(0, 6).join(" · ");
        break;
      }
      case "macro": {
        const r = await syncMacro();
        items = r.ok;
        status = r.errors.length ? (r.ok ? "partial" : "error") : "ok";
        message = r.errors.slice(0, 6).join(" · ");
        break;
      }
      case "sec_directory":
        items = await syncTickerDirectory();
        break;
      case "watchlist_filings": {
        const cos = d.prepare("SELECT DISTINCT c.id, c.cik FROM watchlist_items w JOIN companies c ON c.id = w.company_id").all() as { id: number; cik: string }[];
        const errs: string[] = [];
        for (const c of cos) {
          try {
            await syncCompanyProfile(c.cik);
            items++;
          } catch (e) {
            errs.push((e as Error).message);
          }
        }
        items = checkWatchlistAlerts("filings") + 0 * items;
        status = errs.length ? "partial" : "ok";
        message = errs.slice(0, 4).join(" · ") || `${cos.length} sociétés vérifiées`;
        break;
      }
      case "watchlist_facts": {
        const cos = d.prepare("SELECT DISTINCT c.id FROM watchlist_items w JOIN companies c ON c.id = w.company_id").all() as { id: number }[];
        const errs: string[] = [];
        for (const c of cos) {
          try {
            items += await syncCompanyFacts(c.id);
          } catch (e) {
            errs.push((e as Error).message);
          }
        }
        checkWatchlistAlerts("facts");
        status = errs.length ? "partial" : "ok";
        message = errs.slice(0, 4).join(" · ") || `${cos.length} sociétés recalculées`;
        break;
      }
      case "documents": {
        const { processQueue } = await import("../documents/store");
        items = (await processQueue(5)) as unknown as number;
        break;
      }
      case "daily_brief":
        items = await generateBriefsForAllUsers();
        break;
    }
  } catch (e) {
    status = "error";
    message = (e as Error).message;
  } finally {
    running.delete(job);
    d.prepare("UPDATE sync_runs SET status=?, finished_at=?, items=?, message=? WHERE id=?").run(status, nowIso(), items ?? 0, message || null, id);
  }
  return { status, message };
}

export function lastRuns() {
  return db()
    .prepare(
      `SELECT r.* FROM sync_runs r JOIN (SELECT job, MAX(id) id FROM sync_runs GROUP BY job) m ON m.id = r.id ORDER BY r.job`,
    )
    .all() as { id: number; job: JobId; provider: string; status: string; started_at: string; finished_at: string | null; items: number; message: string | null }[];
}

export function lastSuccess(job: JobId): string | null {
  const r = db().prepare("SELECT finished_at FROM sync_runs WHERE job=? AND status IN ('ok','partial') ORDER BY id DESC LIMIT 1").get(job) as { finished_at: string } | undefined;
  return r?.finished_at ?? null;
}

/** Paris wall-clock HH:MM */
export function parisTime(d = new Date()) {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
}
export function parisDate(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
}

declare global {
   
  var __monarchScheduler: NodeJS.Timeout | undefined;
}

/** In-process scheduler (started from instrumentation.ts). Ticks every minute. */
export function startScheduler() {
  if (globalThis.__monarchScheduler || process.env.MONARCH_SCHEDULER === "off") return;
  const tick = async () => {
    for (const [job, cfg] of Object.entries(JOBS) as [JobId, (typeof JOBS)[JobId]][]) {
      const last = db().prepare("SELECT started_at FROM sync_runs WHERE job=? ORDER BY id DESC LIMIT 1").get(job) as { started_at: string } | undefined;
      const lastAt = last ? Date.parse(last.started_at) : 0;
      let due: boolean;
      if (cfg.atParis) {
        const today = parisDate();
        due = parisTime() >= cfg.atParis && (!last || parisDate(new Date(lastAt)) !== today);
      } else due = Date.now() - lastAt >= cfg.everyMinutes * 60e3;
      if (job === "documents") {
        const n = (db().prepare("SELECT COUNT(*) n FROM documents WHERE status='queued'").get() as { n: number }).n;
        if (!n) continue;
      }
      if (job === "watchlist_filings" || job === "watchlist_facts") {
        const n = (db().prepare("SELECT COUNT(*) n FROM watchlist_items").get() as { n: number }).n;
        if (!n) continue;
      }
      if (due) await runJob(job).catch(() => undefined);
    }
  };
  globalThis.__monarchScheduler = setInterval(() => void tick(), 60e3);
  setTimeout(() => void tick(), 3000);
}

/**
 * Serverless / public-demo mode has no long-lived scheduler: refresh on read
 * when data is missing or stale (quotes > 20 min, macro > 6 h).
 */
export async function ensureFreshData(opts: { background?: boolean } = {}) {
  const hasQuotes = (db().prepare("SELECT COUNT(*) n FROM market_quotes").get() as { n: number }).n > 0;
  if (opts.background && hasQuotes) {
    // render immediately with the stored data; refresh after the response is sent
    const { after } = await import("next/server");
    after(() => ensureFreshData());
    return;
  }
  const age = (job: JobId) => {
    const t = lastSuccess(job);
    return t ? Date.now() - Date.parse(t) : Infinity;
  };
  const tasks: Promise<unknown>[] = [];
  if (age("market_quotes") > 20 * 60e3) tasks.push(runJob("market_quotes"));
  if (age("macro") > 6 * 3600e3) tasks.push(runJob("macro"));
  await Promise.all(tasks);
}
