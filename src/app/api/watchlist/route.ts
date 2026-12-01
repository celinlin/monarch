import { NextResponse } from "next/server";
import { z } from "zod";
import { apiUser } from "@/lib/server/auth";
import { db, nowIso } from "@/lib/server/db";
import { ensureCompany } from "@/lib/server/providers/sec";

const Body = z.object({ ticker: z.string().max(12), group: z.string().max(60).optional(), note: z.string().max(4000).optional(), action: z.enum(["add", "remove", "update"]) });

export async function POST(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  const id = await ensureCompany(p.data.ticker);
  if (!id) return NextResponse.json({ error: "Société introuvable" }, { status: 404 });
  const d = db();
  if (p.data.action === "add") d.prepare("INSERT OR IGNORE INTO watchlist_items (user_id, company_id, thesis_group, note, added_at) VALUES (?,?,?,?,?)").run(u.id, id, p.data.group || "Général", p.data.note ?? null, nowIso());
  else if (p.data.action === "remove") d.prepare("DELETE FROM watchlist_items WHERE user_id=? AND company_id=?").run(u.id, id);
  else d.prepare("UPDATE watchlist_items SET thesis_group=COALESCE(?, thesis_group), note=COALESCE(?, note) WHERE user_id=? AND company_id=?").run(p.data.group ?? null, p.data.note ?? null, u.id, id);
  return NextResponse.json({ ok: true });
}
