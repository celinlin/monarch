import { requireUser } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { Shell } from "@/components/Shell";
import { PUBLIC_DEMO } from "@/lib/demo";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const unread = (db().prepare("SELECT COUNT(*) n FROM alert_events WHERE user_id=? AND read_at IS NULL").get(user.id) as { n: number }).n;
  return <Shell user={{ name: user.name }} unread={unread} demo={PUBLIC_DEMO}>{children}</Shell>;
}
