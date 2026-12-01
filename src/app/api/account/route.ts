import fs from "node:fs";
import { NextResponse } from "next/server";
import { apiUser, endSession } from "@/lib/server/auth";
import { db } from "@/lib/server/db";

export async function GET() {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const d = db();
  const q = (sql: string) => d.prepare(sql).all(u.id);
  const data = {
    exportedAt: new Date().toISOString(),
    user: { email: u.email, name: u.name },
    watchlist: q("SELECT c.ticker, w.thesis_group, w.note, w.added_at FROM watchlist_items w JOIN companies c ON c.id=w.company_id WHERE w.user_id=?"),
    journal: q("SELECT * FROM journal_entries WHERE user_id=?"),
    alertRules: q("SELECT * FROM alert_rules WHERE user_id=?"),
    alerts: q("SELECT * FROM alert_events WHERE user_id=?"),
    aiAnswers: q("SELECT id, question, mode, created_at FROM ai_answers WHERE user_id=?"),
    documents: q("SELECT id, filename, doc_type, issuer, fiscal_year, folder, tags, created_at FROM documents WHERE user_id=?"),
  };
  return new Response(JSON.stringify(data, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="monarch-export.json"` } });
}

export async function DELETE() {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const d = db();
  const files = d.prepare("SELECT storage_path FROM documents WHERE user_id=?").all(u.id) as { storage_path: string }[];
  d.transaction(() => {
    const ids = d.prepare("SELECT id FROM document_chunks WHERE user_id=?").all(u.id) as { id: number }[];
    const del = d.prepare("INSERT INTO chunks_fts(chunks_fts, rowid, text) SELECT 'delete', id, text FROM document_chunks WHERE id = ?");
    for (const { id } of ids) del.run(id);
    d.prepare("DELETE FROM users WHERE id=?").run(u.id); // cascades to all user-owned rows
  })();
  for (const f of files) fs.rmSync(f.storage_path, { force: true });
  await endSession();
  return NextResponse.json({ ok: true });
}
