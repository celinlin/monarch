import { NextResponse } from "next/server";
import { apiUser } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { httpGet, secUserAgent } from "@/lib/server/providers/http";
import { createDocument, processDocument } from "@/lib/server/documents/store";
import { DocumentParseError } from "@/lib/server/documents/parse";

export const maxDuration = 300;

/** Imports the primary document of a SEC filing (10-K, 10-Q, 20-F, 8-K…) into the user's library. */
export async function POST(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { ticker, accession } = (await req.json().catch(() => ({}))) as { ticker?: string; accession?: string };
  if (!accession || !/^[\d-]{10,25}$/.test(accession)) return NextResponse.json({ error: "Accession invalide" }, { status: 400 });
  const f = db().prepare("SELECT f.*, c.ticker, c.id AS cid FROM filings f JOIN companies c ON c.id = f.company_id WHERE f.accession = ?").get(accession) as
    | { url: string; form: string; filing_date: string; primary_document: string | null; ticker: string; cid: number }
    | undefined;
  if (!f || !f.primary_document) return NextResponse.json({ error: "Dépôt introuvable" }, { status: 404 });
  if (!f.url.startsWith("https://www.sec.gov/Archives/")) return NextResponse.json({ error: "URL non autorisée" }, { status: 400 });
  try {
    const res = await httpGet("sec", f.url, { headers: { "User-Agent": secUserAgent() }, timeoutMs: 60000 });
    const buffer = Buffer.from(await res.arrayBuffer());
    const ext = (f.primary_document.split(".").pop() ?? "htm").toLowerCase();
    const filename = `${f.ticker}_${f.form.replace("/", "-")}_${f.filing_date}.${ext}`;
    const r = createDocument(u.id, { filename, mime: ext === "pdf" ? "application/pdf" : "text/html", buffer, sourceUrl: f.url, folder: ticker ?? f.ticker });
    if (!r.duplicateOf) {
      db().prepare("UPDATE documents SET company_id = ? WHERE id = ? AND user_id = ?").run(f.cid, r.id, u.id);
      void processDocument(r.id).catch(() => undefined);
    }
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof DocumentParseError ? e.message : (e as Error).message }, { status: 502 });
  }
}
