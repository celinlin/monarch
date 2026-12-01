import { NextResponse } from "next/server";
import { apiUser } from "@/lib/server/auth";
import { createDocument, listDocuments, processQueue } from "@/lib/server/documents/store";
import { DocumentParseError } from "@/lib/server/documents/parse";

export const maxDuration = 300;

export async function GET(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  return NextResponse.json(listDocuments(u.id, { limit: Number(sp.get("limit") ?? 500) }));
}

/** Multipart upload of one or many files. Processing runs in the background queue. */
export async function POST(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Formulaire invalide" }, { status: 400 });
  const folder = String(form.get("folder") ?? "") || undefined;
  const files = form.getAll("files").filter((f): f is File => typeof f === "object" && "arrayBuffer" in f);
  if (!files.length) return NextResponse.json({ error: "Aucun fichier" }, { status: 400 });
  if (files.length > 200) return NextResponse.json({ error: "200 fichiers maximum par envoi" }, { status: 400 });
  const results = [];
  for (const f of files) {
    try {
      const buffer = Buffer.from(await f.arrayBuffer());
      const r = createDocument(u.id, { filename: f.name.slice(0, 200), mime: f.type || "application/octet-stream", buffer, folder });
      results.push({ filename: f.name, ...r });
    } catch (e) {
      results.push({ filename: f.name, error: e instanceof DocumentParseError ? e.message : `Échec : ${(e as Error).message}` });
    }
  }
  void processQueue(50).catch(() => undefined);
  return NextResponse.json({ results });
}
