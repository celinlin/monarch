import { NextResponse } from "next/server";
import { apiUser } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ensureTickerDirectory, searchDirectory } from "@/lib/server/providers/sec";

export async function GET(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const q = new URL(req.url).searchParams.get("q")?.slice(0, 80) ?? "";
  await ensureTickerDirectory().catch(() => 0);
  const companies = searchDirectory(q, 8);
  const like = `%${q.replace(/[%_]/g, "")}%`;
  const documents = db()
    .prepare("SELECT id, filename, issuer, doc_type, fiscal_year FROM documents WHERE user_id = ? AND (filename LIKE ? OR issuer LIKE ?) ORDER BY created_at DESC LIMIT 6")
    .all(u.id, like, like);
  return NextResponse.json({ companies, documents });
}
