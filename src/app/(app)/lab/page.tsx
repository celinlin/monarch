import { Roadmap } from "@/components/Roadmap";
export const metadata = { title: "Numbers Lab" };
export default function Page() {
  return <Roadmap eyebrow="Numbers Lab" title="Laboratoire quantitatif" phase={2} intro="Explorer de grands ensembles de chiffres : nettoyage, normalisation, statistiques, corrélations, régressions et scénarios, sur un moteur de calcul colonnaire." planned={["Worker Python (Polars / DuckDB) pour les calculs volumineux", "Import de tableaux massifs, détection des valeurs manquantes et anomalies", "Corrélations, régressions, analyses de sensibilité", "Espace de travail multi-sociétés : 15 entreprises × N variables → tableau, graphiques et observations expliquées", "Historique des calculs et des versions"]} today={[{ label: "Graphiques multi-séries et détection de ruptures (fiche entreprise → Graphiques)", href: "/companies/MSFT" }, { label: "Importer et interroger des fichiers Excel / CSV", href: "/documents" }]} />;
}
