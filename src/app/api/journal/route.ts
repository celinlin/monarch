import { NextResponse } from "next/server";
import { z } from "zod";
import { apiUser } from "@/lib/server/auth";
import { db, nowIso } from "@/lib/server/db";

const Entry = z.object({
  id: z.number().int().optional(),
  companyId: z.number().int().nullable().optional(),
  kind: z.enum(["thesis", "pro", "risk", "question", "watch", "note", "review"]),
  title: z.string().min(1).max(300),
  body: z.string().max(20000).default(""),
  status: z.enum(["open", "confirmed", "invalidated", "closed"]).default("open"),
  reviewAt: z.string().max(10).nullable().optional(),
  attachments: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
  delete: z.boolean().optional(),
});

export async function POST(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const p = Entry.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  const e = p.data;
  const d = db();
  if (e.id && e.delete) {
    d.prepare("DELETE FROM journal_entries WHERE id=? AND user_id=?").run(e.id, u.id);
    return NextResponse.json({ ok: true });
  }
  if (e.id) {
    d.prepare("UPDATE journal_entries SET kind=?, title=?, body=?, status=?, review_at=?, updated_at=? WHERE id=? AND user_id=?").run(e.kind, e.title, e.body, e.status, e.reviewAt ?? null, nowIso(), e.id, u.id);
    return NextResponse.json({ ok: true, id: e.id });
  }
  const id = d.prepare("INSERT INTO journal_entries (user_id, company_id, kind, title, body, status, review_at, attachments, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(u.id, e.companyId ?? null, e.kind, e.title, e.body, e.status, e.reviewAt ?? null, JSON.stringify(e.attachments ?? []), nowIso(), nowIso()).lastInsertRowid;
  return NextResponse.json({ ok: true, id: Number(id) });
}
