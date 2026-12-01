import { NextResponse } from "next/server";
import { apiUser } from "@/lib/server/auth";
import { db, nowIso } from "@/lib/server/db";

export async function POST(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { action?: string; ticker?: string; metric?: string; op?: string; value?: number; label?: string };
  const d = db();
  if (body.action === "read_all") d.prepare("UPDATE alert_events SET read_at=? WHERE user_id=? AND read_at IS NULL").run(nowIso(), u.id);
  if (body.action === "rule" && body.ticker && body.metric && (body.op === ">=" || body.op === "<=") && typeof body.value === "number") {
    const c = d.prepare("SELECT id FROM companies WHERE ticker=?").get(body.ticker) as { id: number } | undefined;
    if (!c) return NextResponse.json({ error: "Société inconnue" }, { status: 404 });
    d.prepare("INSERT INTO alert_rules (user_id, company_id, kind, params, created_at) VALUES (?,?,?,?,?)").run(u.id, c.id, "threshold", JSON.stringify({ metric: body.metric, op: body.op, value: body.value, label: body.label }), nowIso());
  }
  return NextResponse.json({ ok: true });
}
