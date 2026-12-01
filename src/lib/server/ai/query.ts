/**
 * Bilingual (FR ↔ EN) expansion of financial vocabulary for full-text search:
 * users ask in French, many filings are in English (and vice-versa).
 * Deterministic dictionary — no model involved.
 */
const LEXICON: [RegExp, string[]][] = [
  [/endettement|dettes?\b|emprunts?|levier/i, ["debt", "borrowings", "indebtedness", "leverage", "notes", "dette", "endettement", "emprunts"]],
  [/trésorerie|liquidit/i, ["cash", "liquidity", "trésorerie", "cash equivalents"]],
  [/chiffre d'affaires|ventes|revenus?/i, ["revenue", "revenues", "net sales", "sales", "chiffre d'affaires"]],
  [/marges?/i, ["margin", "margins", "gross margin", "operating margin", "marge"]],
  [/résultat net|bénéfice/i, ["net income", "net profit", "earnings", "résultat net"]],
  [/résultat opérationnel|ebit\b/i, ["operating income", "income from operations", "résultat opérationnel"]],
  [/free cash|flux de trésorerie|cash-flow|cash flow/i, ["free cash flow", "cash flow", "operating activities", "capital expenditures"]],
  [/risques?/i, ["risk", "risks", "risk factors", "uncertainty", "risque"]],
  [/export|exportation/i, ["export", "export controls", "export control", "license", "entity list", "exportation"]],
  [/chine|chinois/i, ["China", "Chinese", "Chine"]],
  [/contrôles?/i, ["controls", "restrictions", "regulations"]],
  [/hypoth[eè]ses?/i, ["assumptions", "assumption", "expects", "hypothèses"]],
  [/croissance/i, ["growth", "increase", "croissance"]],
  [/perspectives?|guidance|prévisions?|objectifs?/i, ["outlook", "guidance", "expect", "target", "perspectives", "objectifs"]],
  [/annexes?|notes? annexes?/i, ["notes", "note", "accounting policies", "annexe"]],
  [/dividendes?/i, ["dividend", "dividends", "dividende"]],
  [/rachats? d'actions|buyback/i, ["share buyback", "repurchase", "repurchases", "rachat"]],
  [/concurren/i, ["competition", "competitors", "competitive", "concurrence"]],
  [/clients?/i, ["customers", "customer concentration", "clients"]],
  [/fournisseurs?/i, ["suppliers", "supply chain", "fournisseurs"]],
  [/dirigeants?|gouvernance|rémunération/i, ["management", "board", "governance", "remuneration", "compensation"]],
  [/stratégie/i, ["strategy", "strategic", "stratégie"]],
  [/investissements?|capex/i, ["capital expenditures", "capex", "investments", "investissements"]],
  [/dépréciation|goodwill|écart d'acquisition/i, ["impairment", "goodwill", "dépréciation"]],
  [/litiges?|procès|juridique/i, ["litigation", "legal proceedings", "lawsuit", "litiges"]],
  [/change|devises?/i, ["foreign exchange", "currency", "exchange rate", "change"]],
  [/taux d'intérêt/i, ["interest rate", "interest rates"]],
  [/intelligence artificielle|\bia\b/i, ["AI", "artificial intelligence"]],
  [/segments?|activités?/i, ["segment", "segments", "business lines"]],
];

/** Generic words that add noise to BM25 ranking. */
const NOISE = /\b(comment|cette|cet|ces|entreprise|société|évolué|évolution|entre|quels?|quelles?|sont|mentionnés?|présente|présentes?|important(e|es|s)?|principales?|dans|les|des|une|est-ce|qu'est|ont|a-t-il|t-il|elle|il|leur|leurs|depuis|sur|avec)\b/gi;

export function expandQuery(q: string): string {
  const extra = new Set<string>();
  for (const [re, words] of LEXICON) if (re.test(q)) words.forEach((w) => extra.add(w));
  const core = q.replace(NOISE, " ").replace(/\s+/g, " ").trim();
  return [core, ...extra].join(" ");
}
