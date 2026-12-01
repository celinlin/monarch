import { NextResponse } from "next/server";
import { apiUser } from "@/lib/server/auth";
import { getCompany, seriesFor, type Granularity } from "@/lib/server/fundamentals/service";

export async function GET(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const c = getCompany(sp.get("ticker") ?? "");
  if (!c) return NextResponse.json({ error: "Société inconnue" }, { status: 404 });
  const g = (["annual", "quarterly", "ttm"].includes(sp.get("g") ?? "") ? sp.get("g") : "annual") as Granularity;
  const s = seriesFor(c, g);
  const p = s[sp.get("metric") ?? ""]?.find((x) => x.period === sp.get("period"));
  if (!p) return NextResponse.json({ error: "Valeur introuvable" }, { status: 404 });
  return NextResponse.json({ point: p, company: { ticker: c.ticker, name: c.name, currency: c.reporting_currency, retrievedAt: c.facts_retrieved_at } });
}
