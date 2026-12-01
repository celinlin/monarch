import { NextResponse } from "next/server";
import { apiUser } from "@/lib/server/auth";
import { fetchYahoo } from "@/lib/server/providers/market";

export async function GET(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const s = new URL(req.url).searchParams.get("symbol") ?? "";
  if (!/^[\w.^=\-]{1,15}$/.test(s)) return NextResponse.json({ error: "Symbole invalide" }, { status: 400 });
  try {
    const q = await fetchYahoo(s, new URL(req.url).searchParams.get("range") ?? "1y");
    return NextResponse.json(q ? { ...q, provider: "Yahoo Finance (différé, non officiel)" } : { disabled: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
