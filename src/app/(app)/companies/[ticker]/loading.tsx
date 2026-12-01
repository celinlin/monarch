export default function Loading() {
  return (
    <div className="max-w-[1240px] mx-auto space-y-6" aria-busy>
      <div className="skeleton h-4 w-40" />
      <div className="skeleton h-10 w-80" />
      <div className="text-[13px] text-ink-3">Chargement des dépôts SEC et normalisation des données XBRL…</div>
      <div className="grid md:grid-cols-4 gap-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-24" />)}</div>
      <div className="skeleton h-72 w-full" />
    </div>
  );
}
