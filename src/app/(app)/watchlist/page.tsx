import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { PUBLIC_DEMO } from "@/lib/demo";
import { db } from "@/lib/server/db";
import { getCompany, seriesFor } from "@/lib/server/fundamentals/service";
import { latest } from "@/lib/server/fundamentals/metrics";
import { listAlerts, describeFiling } from "@/lib/server/alerts";
import { PageHeader } from "@/components/ui";
import { SyncButton } from "@/components/SyncButton";
import { WatchlistView, type WatchRow } from "@/components/watchlist/WatchlistView";

export const metadata = { title: "Watchlist" };

export default async function Watchlist() {
  const user = await requireUser();
  const d = db();
  if (PUBLIC_DEMO)
    return (
      <div className="max-w-[760px] mx-auto">
        <PageHeader eyebrow="Démo publique" title="Watchlist" sub="Cet espace est personnel : il est disponible dans votre propre instance MONARCH (connexion sécurisée, données isolées), pas dans la démo publique en lecture seule." />
        <Link href="/companies" className="inline-flex h-9 px-3 rounded-lg bg-ink text-bg text-[13px] items-center">Explorer les entreprises</Link>
      </div>
    );
  const items = d.prepare("SELECT w.company_id, w.thesis_group, w.note, w.added_at FROM watchlist_items w WHERE w.user_id=? ORDER BY w.thesis_group, w.added_at").all(user.id) as { company_id: number; thesis_group: string; note: string | null; added_at: string }[];
  const rows: WatchRow[] = items.map((it) => {
    const c = getCompany(it.company_id)!;
    const t = seriesFor(c, "ttm");
    const a = seriesFor(c, "annual");
    const pick = (k: string) => {
      const p = latest(t[k]) ?? latest(a[k]);
      return p ? { v: p.value, p: p.period } : null;
    };
    const f = d.prepare("SELECT form, filing_date, items, url FROM filings WHERE company_id=? AND form IN ('10-K','10-Q','20-F','8-K','6-K','40-F') ORDER BY filing_date DESC LIMIT 1").get(c.id) as { form: string; filing_date: string; items: string | null; url: string } | undefined;
    const rules = d.prepare("SELECT id, params FROM alert_rules WHERE user_id=? AND company_id=? AND active=1").all(user.id, c.id) as { id: number; params: string }[];
    return {
      ticker: c.ticker, name: c.name, currency: c.reporting_currency, group: it.thesis_group, note: it.note, addedAt: it.added_at,
      revenue: pick("revenue"), growth: pick("revenue_growth"), opMargin: pick("operating_margin"), fcfMargin: pick("fcf_margin"), roic: pick("roic"), ndEbitda: pick("net_debt_to_ebitda"),
      lastFiling: f ? { label: describeFiling(f.form, f.items), date: f.filing_date, url: f.url } : null,
      rules: rules.map((r) => ({ id: r.id, ...(JSON.parse(r.params) as { metric: string; op: string; value: number; label?: string }) })),
    };
  });
  const alerts = listAlerts(user.id, 80);
  return (
    <div className="max-w-[1240px] mx-auto">
      <PageHeader eyebrow="Suivi" title="Watchlist" sub="Vos sociétés classées par thèse. MONARCH surveille leurs dépôts SEC et recalcule leurs indicateurs ; les alertes sont préparées même lorsque vous n’êtes pas connecté." right={<SyncButton job="watchlist_filings" label="Vérifier les publications" />} />
      <WatchlistView rows={rows} alerts={alerts} />
    </div>
  );
}
