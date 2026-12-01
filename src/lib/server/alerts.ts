import "server-only";
import { db, nowIso } from "./db";
import { getCompany, seriesFor } from "./fundamentals/service";
import { latest } from "./fundamentals/metrics";

const RESULT_FORMS = new Set(["10-K", "10-Q", "20-F", "40-F", "6-K", "8-K", "10-K/A", "10-Q/A", "20-F/A"]);

export const FORM_LABEL: Record<string, string> = {
  "10-K": "Rapport annuel (10-K)",
  "10-Q": "Rapport trimestriel (10-Q)",
  "20-F": "Rapport annuel émetteur étranger (20-F)",
  "40-F": "Rapport annuel (40-F)",
  "6-K": "Communication émetteur étranger (6-K)",
  "8-K": "Événement important (8-K)",
};

export function describeFiling(form: string, items: string | null) {
  if (form === "8-K" && items?.split(",").includes("2.02")) return "Publication de résultats (8-K, item 2.02)";
  if (form === "8-K" && items?.split(",").includes("5.02")) return "Changement de dirigeants (8-K, item 5.02)";
  if (form === "8-K" && items?.split(",").includes("1.01")) return "Accord important (8-K, item 1.01)";
  return FORM_LABEL[form] ?? form;
}

/** Creates in-app alert events. Dedupe keys make the job idempotent. Returns number of new events. */
export function checkWatchlistAlerts(scope: "filings" | "facts"): number {
  const d = db();
  const ins = d.prepare(
    `INSERT OR IGNORE INTO alert_events (user_id, rule_id, company_id, kind, title, body, source_url, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  let n = 0;
  const items = d
    .prepare("SELECT w.user_id, w.company_id, w.added_at, c.ticker, c.name FROM watchlist_items w JOIN companies c ON c.id = w.company_id")
    .all() as { user_id: number; company_id: number; added_at: string; ticker: string; name: string }[];
  for (const it of items) {
    if (scope === "filings") {
      const fs = d
        .prepare("SELECT accession, form, filing_date, items, url FROM filings WHERE company_id = ? AND filing_date >= date(?, '-3 days') ORDER BY filing_date DESC LIMIT 20")
        .all(it.company_id, it.added_at.slice(0, 10)) as { accession: string; form: string; filing_date: string; items: string | null; url: string }[];
      for (const f of fs) {
        if (!RESULT_FORMS.has(f.form)) continue;
        if (f.form === "8-K" && !/(2\.02|5\.02|1\.01|2\.01|8\.01)/.test(f.items ?? "")) continue;
        const r = ins.run(it.user_id, null, it.company_id, "filing", `${it.ticker} — ${describeFiling(f.form, f.items)}`, `Déposé le ${f.filing_date} auprès de la SEC.`, f.url, `filing:${f.accession}`, nowIso());
        n += r.changes;
      }
    } else {
      const c = getCompany(it.company_id);
      if (!c) continue;
      const s = seriesFor(c, "annual");
      const fcf = s.fcf ?? [];
      const last = latest(fcf);
      const prev = last && fcf.find((p) => p.fiscalYear === last.fiscalYear - 1 && p.value != null);
      if (last && prev && prev.value && Math.abs(last.value! / prev.value - 1) >= 0.25) {
        const pct = ((last.value! / prev.value - 1) * 100).toFixed(0);
        const r = ins.run(it.user_id, null, it.company_id, "metric", `${it.ticker} — free cash-flow ${Number(pct) > 0 ? "+" : ""}${pct} % sur ${last.period}`, `Variation calculée : FCF ${last.period} vs ${prev.period} (cash-flow opérationnel − CAPEX, données SEC).`, `/companies/${it.ticker}?metric=fcf`, `fcf:${it.company_id}:${last.period}`, nowIso());
        n += r.changes;
      }
      // custom criterion rules
      const rules = d.prepare("SELECT * FROM alert_rules WHERE user_id = ? AND company_id = ? AND active = 1 AND kind = 'threshold'").all(it.user_id, it.company_id) as { id: number; params: string }[];
      for (const rule of rules) {
        const p = JSON.parse(rule.params) as { metric: string; op: ">=" | "<="; value: number; label?: string };
        const v = latest(s[p.metric]);
        if (!v || v.value == null) continue;
        const ok = p.op === ">=" ? v.value >= p.value : v.value <= p.value;
        if (!ok) {
          const r = ins.run(it.user_id, rule.id, it.company_id, "criterion", `${it.ticker} ne respecte plus : ${p.label ?? `${p.metric} ${p.op} ${p.value}`}`, `Valeur ${v.period} : ${v.value.toFixed(4)}.`, `/companies/${it.ticker}?metric=${p.metric}`, `rule:${rule.id}:${v.period}`, nowIso());
          n += r.changes;
        }
      }
    }
  }
  return n;
}

export function listAlerts(userId: number, limit = 50) {
  return db()
    .prepare("SELECT a.*, c.ticker FROM alert_events a LEFT JOIN companies c ON c.id = a.company_id WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT ?")
    .all(userId, limit) as { id: number; kind: string; title: string; body: string | null; source_url: string | null; created_at: string; read_at: string | null; ticker: string | null }[];
}
