import { Roadmap } from "@/components/Roadmap";
export const metadata = { title: "Screener" };
export default function Page() {
  return <Roadmap eyebrow="Investment Screener" title="Screener" phase={2} intro="Filtrer l’univers selon des critères objectifs, en langage naturel ou par filtres explicites, avec un score multicritère transparent." planned={["Univers complet via les « frames » XBRL SEC (un appel par métrique et par période)", "Filtres : pays, place, secteur, capitalisation, croissance, marges, ROIC, cash-flow, dette, multiples, dividendes, volatilité, liquidité", "Requête en langage naturel traduite en filtres visibles et modifiables", "Opportunity Research Score configurable, pondérations et données affichées — jamais présenté comme une prédiction"]} today={[{ label: "Comparer des sociétés sur des indicateurs normalisés", href: "/companies/compare?t=MSFT,GOOGL,AMZN,META" }, { label: "Créer des alertes sur critères dans la watchlist", href: "/watchlist" }]} />;
}
