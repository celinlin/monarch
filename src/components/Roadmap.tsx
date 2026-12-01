import Link from "next/link";
import { PageHeader } from "./ui";

export function Roadmap({ eyebrow, title, phase, intro, planned, today }: { eyebrow: string; title: string; phase: number; intro: string; planned: string[]; today: { label: string; href: string }[] }) {
  return (
    <div className="max-w-[900px] mx-auto">
      <PageHeader eyebrow={`${eyebrow} · phase ${phase}`} title={title} sub={intro} />
      <div className="grid md:grid-cols-2 gap-8">
        <section>
          <div className="eyebrow mb-3">Prévu</div>
          <ul className="space-y-2">{planned.map((p) => <li key={p} className="text-[14px] text-ink-2 flex gap-2"><span className="text-ink-3">—</span>{p}</li>)}</ul>
        </section>
        <section>
          <div className="eyebrow mb-3">Déjà disponible</div>
          <div className="space-y-2">{today.map((t) => <Link key={t.href} href={t.href} className="block rounded-xl border border-line bg-surface px-4 py-3 text-[14px] hover:border-accent">{t.label} →</Link>)}</div>
        </section>
      </div>
      <p className="mt-10 text-[12px] text-ink-3">Les fondations sont en place : moteur de calcul déterministe testé, séries normalisées avec provenance, export des données autorisées.</p>
    </div>
  );
}
