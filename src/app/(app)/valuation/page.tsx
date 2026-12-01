import { Roadmap } from "@/components/Roadmap";
export const metadata = { title: "Valuation Studio" };
export default function Page() {
  return <Roadmap eyebrow="Valuation Studio" title="Modélisation et valorisation" phase={3} intro="DCF, comparables et scénarios avec formules documentées, historique séparé des prévisions et matrice de sensibilité." planned={["DCF : FCF prévisionnels, croissance, marges, CAPEX, BFR, WACC, valeur terminale, valeur par action", "Comparables : sélection, ajustements, fourchettes", "Scénarios prudent / central / optimiste / personnalisés", "Matrice de sensibilité, formules vérifiables, export"]} today={[{ label: "Multiples de marché actuels avec formules (fiche entreprise → Valorisation)", href: "/companies/ASML" }]} />;
}
