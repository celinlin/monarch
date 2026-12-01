import { NextResponse } from "next/server";
import { apiUser } from "@/lib/server/auth";
import { JOBS, runJob, type JobId } from "@/lib/server/jobs/runner";

export const maxDuration = 300;
export async function POST(req: Request) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { job } = (await req.json().catch(() => ({}))) as { job?: string };
  const jobs = job === "all" ? (["market_quotes", "macro", "watchlist_filings", "daily_brief"] as JobId[]) : job && job in JOBS ? [job as JobId] : [];
  if (!jobs.length) return NextResponse.json({ error: "Tâche inconnue" }, { status: 400 });
  const results: Record<string, unknown> = {};
  for (const j of jobs) results[j] = await runJob(j);
  return NextResponse.json(results);
}
