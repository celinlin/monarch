import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { PUBLIC_DEMO } from "@/lib/demo";
import { listDocuments } from "@/lib/server/documents/store";
import { searchLibrary } from "@/lib/server/documents/search";
import { DOC_TYPE_LABELS } from "@/lib/server/documents/analyze";
import { db } from "@/lib/server/db";
import { PageHeader } from "@/components/ui";
import { Library } from "@/components/documents/Library";

export const metadata = { title: "Documents" };

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser();
  const { q } = await searchParams;
  if (PUBLIC_DEMO)
    return (
      <div className="max-w-[760px] mx-auto">
        <PageHeader eyebrow="Démo publique" title="Documents" sub="Cet espace est personnel : il est disponible dans votre propre instance MONARCH (connexion sécurisée, données isolées), pas dans la démo publique en lecture seule." />
        <Link href="/companies" className="inline-flex h-9 px-3 rounded-lg bg-ink text-bg text-[13px] items-center">Explorer les entreprises</Link>
      </div>
    );
  const docs = listDocuments(user.id, { limit: 2000 });
  const hits = q?.trim() ? searchLibrary(user.id, q, { limit: 30 }) : null;
  const companies = db().prepare("SELECT DISTINCT c.id, c.ticker, c.name FROM documents d JOIN companies c ON c.id = d.company_id WHERE d.user_id = ? ORDER BY c.ticker").all(user.id) as { id: number; ticker: string; name: string }[];
  return (
    <div className="max-w-[1240px] mx-auto">
      <PageHeader eyebrow="Document Intelligence Lab" title="Documents" sub="Importez rapports, présentations, transcripts et tableurs. Chaque document est classé, découpé, indexé ; chaque chiffre extrait garde sa page d’origine." />
      <Library docs={docs} hits={hits} q={q ?? ""} typeLabels={DOC_TYPE_LABELS} companies={companies} />
    </div>
  );
}
