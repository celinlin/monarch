import fs from "node:fs";
import { apiUser } from "@/lib/server/auth";
import { getDocumentFile } from "@/lib/server/documents/store";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await apiUser();
  if (!u) return new Response("Non authentifié", { status: 401 });
  const f = getDocumentFile(u.id, Number((await params).id));
  if (!f || !fs.existsSync(f.path)) return new Response("Introuvable", { status: 404 });
  const safe = f.filename.replace(/[^\w.\- ]+/g, "_");
  // Always served as attachment, never rendered inline (uploaded content is untrusted).
  return new Response(fs.readFileSync(f.path), {
    headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${safe}"`, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" },
  });
}
