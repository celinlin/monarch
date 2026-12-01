/**
 * Deterministic financial formula engine. Every derived value carries its
 * formula and the exact inputs (with their own provenance). No estimation:
 * if an input is missing the result is null and the reason is recorded.
 * Formulas are covered by tests/metrics.test.ts.
 */
import { CONCEPT_BY_KEY } from "./concepts";
import type { CalcProv, Granularity, InputRef, Point, SeriesMap } from "./normalize";

export type ValueKind = "currency" | "pct" | "x" | "per_share" | "shares" | "days";

export type DerivedDef = {
  key: string;
  label: string;
  kind: ValueKind;
  group: "profitability" | "growth" | "cash" | "balance" | "returns" | "income";
  formula: string;
  explain: string;
  better?: "higher" | "lower";
};

export const DERIVED: DerivedDef[] = [
  { key: "revenue_growth", label: "Croissance du CA", kind: "pct", group: "growth", formula: "CA(t) / CA(t−1) − 1", explain: "Variation du chiffre d'affaires par rapport à la même période un an plus tôt.", better: "higher" },
  { key: "net_income_growth", label: "Croissance du résultat net", kind: "pct", group: "growth", formula: "RN(t) / RN(t−1) − 1", explain: "Variation du résultat net sur un an. Non significative si la base est négative.", better: "higher" },
  { key: "eps_growth", label: "Croissance du BPA dilué", kind: "pct", group: "growth", formula: "BPA(t) / BPA(t−1) − 1", explain: "Variation du bénéfice par action dilué sur un an.", better: "higher" },
  { key: "gross_margin", label: "Taux de marge brute", kind: "pct", group: "profitability", formula: "Marge brute / CA (ou (CA − coût des ventes) / CA)", explain: "Part du chiffre d'affaires restant après les coûts directs. Mesure le pouvoir de prix.", better: "higher" },
  { key: "ebitda", label: "EBITDA", kind: "currency", group: "income", formula: "EBIT + dotations aux amortissements", explain: "Indicateur non normé calculé : résultat opérationnel publié + D&A du tableau des flux. N'est pas un agrégat publié.", better: "higher" },
  { key: "ebitda_margin", label: "Marge d'EBITDA", kind: "pct", group: "profitability", formula: "EBITDA / CA", explain: "Rentabilité opérationnelle avant amortissements.", better: "higher" },
  { key: "operating_margin", label: "Marge opérationnelle", kind: "pct", group: "profitability", formula: "EBIT / CA", explain: "Part du chiffre d'affaires transformée en résultat d'exploitation.", better: "higher" },
  { key: "net_margin", label: "Marge nette", kind: "pct", group: "profitability", formula: "Résultat net / CA", explain: "Part du chiffre d'affaires transformée en bénéfice net.", better: "higher" },
  { key: "fcf", label: "Free cash-flow", kind: "currency", group: "cash", formula: "Cash-flow opérationnel − CAPEX", explain: "Trésorerie générée après investissements de maintien et de croissance.", better: "higher" },
  { key: "fcf_margin", label: "Marge de FCF", kind: "pct", group: "cash", formula: "FCF / CA", explain: "Part du chiffre d'affaires convertie en free cash-flow.", better: "higher" },
  { key: "cash_conversion", label: "Conversion en cash", kind: "pct", group: "cash", formula: "FCF / Résultat net", explain: "Capacité à transformer le bénéfice comptable en trésorerie. < 100 % durablement : à investiguer.", better: "higher" },
  { key: "capex_to_revenue", label: "Intensité capitalistique", kind: "pct", group: "cash", formula: "CAPEX / CA", explain: "Investissements rapportés au chiffre d'affaires." },
  { key: "shareholder_returns", label: "Retour aux actionnaires", kind: "currency", group: "cash", formula: "Dividendes versés + rachats d'actions", explain: "Trésorerie rendue aux actionnaires sur la période." },
  { key: "total_debt", label: "Dette brute", kind: "currency", group: "balance", formula: "Dette CT + Dette LT", explain: "Endettement financier brut (hors dettes locatives si publiées séparément).", better: "lower" },
  { key: "net_debt", label: "Dette nette", kind: "currency", group: "balance", formula: "Dette brute − trésorerie − placements CT", explain: "Négative = trésorerie nette.", better: "lower" },
  { key: "net_debt_to_ebitda", label: "Dette nette / EBITDA", kind: "x", group: "balance", formula: "Dette nette / EBITDA", explain: "Nombre d'années d'EBITDA nécessaires pour rembourser la dette nette.", better: "lower" },
  { key: "debt_to_equity", label: "Dette / capitaux propres", kind: "x", group: "balance", formula: "Dette brute / Capitaux propres", explain: "Levier financier comptable.", better: "lower" },
  { key: "current_ratio", label: "Ratio de liquidité générale", kind: "x", group: "balance", formula: "Actifs courants / Passifs courants", explain: "Capacité à couvrir les dettes court terme par les actifs court terme.", better: "higher" },
  { key: "interest_coverage", label: "Couverture des intérêts", kind: "x", group: "balance", formula: "EBIT / Charges d'intérêts", explain: "Combien de fois le résultat d'exploitation couvre les intérêts.", better: "higher" },
  { key: "roe", label: "ROE", kind: "pct", group: "returns", formula: "Résultat net / moyenne des capitaux propres (début, fin)", explain: "Rentabilité des capitaux propres. Gonflée par le levier ou des capitaux propres faibles (rachats).", better: "higher" },
  { key: "roa", label: "ROA", kind: "pct", group: "returns", formula: "Résultat net / moyenne du total des actifs", explain: "Rentabilité de l'ensemble des actifs.", better: "higher" },
  { key: "roic", label: "ROIC", kind: "pct", group: "returns", formula: "EBIT × (1 − taux d'impôt effectif) / moyenne (capitaux propres + dette brute − trésorerie)", explain: "Rendement du capital investi après impôt. Taux effectif = impôt / résultat avant impôt, borné entre 0 et 50 %.", better: "higher" },
  { key: "payout_ratio", label: "Taux de distribution", kind: "pct", group: "cash", formula: "Dividendes versés / Résultat net", explain: "Part du bénéfice distribuée en dividendes." },
];
export const DERIVED_BY_KEY = Object.fromEntries(DERIVED.map((d) => [d.key, d])) as Record<string, DerivedDef>;

// ---------- pure formulas (unit-tested) ----------
export const F = {
  growth: (cur: number, prev: number) => (prev > 0 ? cur / prev - 1 : null),
  ratio: (a: number, b: number) => (b !== 0 ? a / b : null),
  margin: (a: number, revenue: number) => (revenue > 0 ? a / revenue : null),
  avg: (a: number, b: number) => (a + b) / 2,
  effectiveTax: (tax: number, pretax: number) => (pretax > 0 ? Math.min(0.5, Math.max(0, tax / pretax)) : null),
  nopat: (ebit: number, taxRate: number) => ebit * (1 - taxRate),
  netDebt: (debt: number, cash: number, sti = 0) => debt - cash - sti,
  fcf: (cfo: number, capex: number) => cfo - Math.abs(capex),
  /** Compound annual growth rate between two positive values over n years */
  cagr: (first: number, last: number, years: number) => (first > 0 && last > 0 && years > 0 ? (last / first) ** (1 / years) - 1 : null),
  stdev: (xs: number[]) => {
    if (xs.length < 2) return null;
    const m = xs.reduce((s, x) => s + x, 0) / xs.length;
    return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
  },
};

// ---------- series engine ----------
type Lookup = (key: string, period: string) => Point | undefined;

function ref(series: SeriesMap, key: string, p: Point): InputRef {
  const label = CONCEPT_BY_KEY[key]?.label ?? DERIVED_BY_KEY[key]?.label ?? key;
  return { metric: key, label, period: p.period, value: p.value as number, unit: CONCEPT_BY_KEY[key]?.unit ?? DERIVED_BY_KEY[key]?.kind ?? "", provenance: p.provenance };
}

export function computeDerived(base: SeriesMap, granularity: Granularity): SeriesMap {
  const all: SeriesMap = { ...base };
  const idx = new Map<string, Map<string, Point>>();
  const index = (key: string) => {
    if (!idx.has(key)) idx.set(key, new Map((all[key] ?? []).map((p) => [p.period, p])));
    return idx.get(key)!;
  };
  const get: Lookup = (key, period) => {
    const p = index(key).get(period);
    return p && p.value != null ? p : undefined;
  };
  const periods = (key: string) => (all[key] ?? []).map((p) => p.period);
  /** previous comparable period: same quarter last year, previous FY, or TTM 4 quarters before */
  const prevPeriod = (period: string) => period.replace(/FY(\d{4})/, (_, y) => `FY${Number(y) - 1}`);

  const put = (key: string, rows: Point[]) => {
    all[key] = rows;
    idx.delete(key);
  };

  const def = (k: string) => DERIVED_BY_KEY[k];
  const make = (key: string, at: Point, value: number | null, inputs: InputRef[], assumptions?: string[]): Point => ({
    period: at.period,
    periodEnd: at.periodEnd,
    fiscalYear: at.fiscalYear,
    quarter: at.quarter,
    value,
    provenance: { kind: "calculated", formula: def(key).formula, inputs, assumptions } as CalcProv,
  });

  const unary = (key: string, a: string, b: string, fn: (x: number, y: number) => number | null, assumptions?: string[]) => {
    const rows: Point[] = [];
    for (const per of periods(a)) {
      const pa = get(a, per);
      const pb = get(b, per);
      if (!pa || !pb) continue;
      rows.push(make(key, pa, fn(pa.value!, pb.value!), [ref(all, a, pa), ref(all, b, pb)], assumptions));
    }
    put(key, rows);
  };
  const growth = (key: string, src: string) => {
    const rows: Point[] = [];
    for (const per of periods(src)) {
      const cur = get(src, per);
      const prev = get(src, prevPeriod(per));
      if (!cur || !prev) continue;
      rows.push(make(key, cur, F.growth(cur.value!, prev.value!), [ref(all, src, cur), ref(all, src, prev)], prev.value! <= 0 ? ["Base négative ou nulle : croissance non significative."] : undefined));
    }
    put(key, rows);
  };
  /** ratio of a flow over the average of a stock at period start/end */
  const overAverage = (key: string, flowKey: string, stockKey: string, flowSeries?: string) => {
    const rows: Point[] = [];
    for (const per of periods(flowSeries ?? flowKey)) {
      const f = get(flowSeries ?? flowKey, per);
      const s1 = get(stockKey, per);
      const s0 = get(stockKey, prevPeriod(per));
      if (!f || !s1) continue;
      const denom = s0 ? F.avg(s1.value!, s0.value!) : s1.value!;
      const inputs = [ref(all, flowSeries ?? flowKey, f), ref(all, stockKey, s1)];
      if (s0) inputs.push(ref(all, stockKey, s0));
      rows.push(make(key, f, denom > 0 ? f.value! / denom : null, inputs, s0 ? undefined : ["Valeur d'ouverture indisponible : dénominateur = valeur de clôture."]));
    }
    put(key, rows);
  };

  growth("revenue_growth", "revenue");
  growth("net_income_growth", "net_income");
  growth("eps_growth", "eps_diluted");

  // gross margin: published gross profit, else revenue − cost of revenue
  {
    const rows: Point[] = [];
    for (const per of periods("revenue")) {
      const r = get("revenue", per);
      if (!r) continue;
      const gp = get("gross_profit", per);
      const cor = get("cost_of_revenue", per);
      if (gp) rows.push(make("gross_margin", r, F.margin(gp.value!, r.value!), [ref(all, "gross_profit", gp), ref(all, "revenue", r)]));
      else if (cor) rows.push(make("gross_margin", r, F.margin(r.value! - cor.value!, r.value!), [ref(all, "revenue", r), ref(all, "cost_of_revenue", cor)], ["Marge brute non publiée : calculée comme CA − coût des ventes."]));
    }
    put("gross_margin", rows);
  }
  unary("operating_margin", "operating_income", "revenue", F.margin);
  unary("net_margin", "net_income", "revenue", F.margin);
  unary("ebitda", "operating_income", "d_and_a", (a, b) => a + b);
  unary("ebitda_margin", "ebitda", "revenue", F.margin);
  unary("fcf", "cfo", "capex", F.fcf);
  unary("fcf_margin", "fcf", "revenue", F.margin);
  unary("cash_conversion", "fcf", "net_income", (a, b) => (b > 0 ? a / b : null));
  unary("capex_to_revenue", "capex", "revenue", (a, b) => F.margin(Math.abs(a), b));
  unary("payout_ratio", "dividends_paid", "net_income", (a, b) => (b > 0 ? Math.abs(a) / b : null));
  {
    const rows: Point[] = [];
    for (const per of new Set([...periods("dividends_paid"), ...periods("buybacks")])) {
      const d = get("dividends_paid", per);
      const b = get("buybacks", per);
      const at = d ?? b;
      if (!at) continue;
      const inputs = [d && ref(all, "dividends_paid", d), b && ref(all, "buybacks", b)].filter(Boolean) as InputRef[];
      const miss = !d ? ["Dividendes non publiés pour la période : comptés 0."] : !b ? ["Rachats non publiés pour la période : comptés 0."] : undefined;
      rows.push(make("shareholder_returns", at, Math.abs(d?.value ?? 0) + Math.abs(b?.value ?? 0), inputs, miss));
    }
    put("shareholder_returns", rows.sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)));
  }
  // total debt: requires long-term debt; missing short-term component is stated explicitly
  {
    const rows: Point[] = [];
    const pers = new Set([...periods("long_term_debt"), ...periods("short_term_debt")]);
    for (const per of pers) {
      const lt = get("long_term_debt", per);
      const st = get("short_term_debt", per);
      const at = lt ?? st;
      if (!at) continue;
      const inputs = [lt && ref(all, "long_term_debt", lt), st && ref(all, "short_term_debt", st)].filter(Boolean) as InputRef[];
      const assumptions = !lt ? ["Dette long terme non publiée sous un concept reconnu : comptée 0."] : !st ? ["Dette court terme non publiée sous un concept reconnu : comptée 0."] : undefined;
      rows.push(make("total_debt", at, (lt?.value ?? 0) + (st?.value ?? 0), inputs, assumptions));
    }
    put("total_debt", rows.sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)));
  }
  {
    const rows: Point[] = [];
    for (const per of periods("total_debt")) {
      const d = get("total_debt", per);
      const c = get("cash", per);
      if (!d || !c) continue;
      const s = get("st_investments", per);
      const inputs = [ref(all, "total_debt", d), ref(all, "cash", c)];
      if (s) inputs.push(ref(all, "st_investments", s));
      rows.push(make("net_debt", d, F.netDebt(d.value!, c.value!, s?.value ?? 0), inputs, s ? undefined : ["Placements court terme non publiés : non déduits."]));
    }
    put("net_debt", rows);
  }
  unary("net_debt_to_ebitda", "net_debt", "ebitda", (a, b) => (b > 0 ? a / b : null));
  unary("debt_to_equity", "total_debt", "equity", (a, b) => (b > 0 ? a / b : null));
  unary("current_ratio", "current_assets", "current_liabilities", F.ratio);
  unary("interest_coverage", "operating_income", "interest_expense", (a, b) => (b > 0 ? a / b : null));

  // returns need flows and balance sheet on the same period labels; TTM uses period-end balances
  overAverage("roe", "net_income", "equity");
  overAverage("roa", "net_income", "total_assets");
  {
    // invested capital series
    const ic: Point[] = [];
    for (const per of periods("equity")) {
      const e = get("equity", per);
      const d = get("total_debt", per);
      const c = get("cash", per);
      if (!e || !d || !c) continue;
      ic.push({ ...e, value: e.value! + d.value! - c.value!, provenance: { kind: "calculated", formula: "Capitaux propres + dette brute − trésorerie", inputs: [ref(all, "equity", e), ref(all, "total_debt", d), ref(all, "cash", c)] } });
    }
    put("_invested_capital", ic);
    const nopat: Point[] = [];
    for (const per of periods("operating_income")) {
      const ebit = get("operating_income", per);
      const tax = get("income_tax", per);
      const pt = get("pretax_income", per);
      if (!ebit || !tax || !pt) continue;
      const rate = F.effectiveTax(tax.value!, pt.value!);
      if (rate == null) continue;
      nopat.push({ ...ebit, value: F.nopat(ebit.value!, rate), provenance: { kind: "calculated", formula: `EBIT × (1 − ${(rate * 100).toFixed(1)} %)`, inputs: [ref(all, "operating_income", ebit), ref(all, "income_tax", tax), ref(all, "pretax_income", pt)] } });
    }
    put("_nopat", nopat);
    overAverage("roic", "_nopat", "_invested_capital");
  }
  if (granularity === "quarterly") {
    // A single quarter's flow over a balance is not annualised: these ratios are shown on annual and TTM views only.
    for (const k of ["roe", "roa", "roic", "net_debt_to_ebitda", "interest_coverage"]) delete all[k];
  }
  delete all._invested_capital;
  delete all._nopat;
  return all;
}

/** Ratios that are misleading for some industries (SIC based) and what to use instead. */
export function sectorRelevance(sic: string | null): { profile: string; notRelevant: Record<string, string>; note?: string } {
  const s = Number(sic ?? 0);
  if (s >= 6000 && s <= 6199) {
    const why = "Non pertinent pour une banque : la dette est la matière première de l'activité. Préférer ROE, ROA, P/B et (hors périmètre XBRL standard) ratio CET1, coût du risque, coefficient d'exploitation.";
    return {
      profile: "Banque / établissement de crédit",
      notRelevant: { gross_margin: why, ebitda: why, ebitda_margin: why, net_debt: why, net_debt_to_ebitda: why, current_ratio: why, debt_to_equity: why, fcf: why, fcf_margin: why, cash_conversion: why, roic: why },
      note: "Les métriques de solvabilité réglementaire ne figurent pas dans les données XBRL standard SEC.",
    };
  }
  if (s >= 6300 && s <= 6411) {
    const why = "Peu pertinent pour un assureur : préférer ROE, P/B, ratio combiné et ratio de solvabilité (à extraire des rapports).";
    return { profile: "Assurance", notRelevant: { gross_margin: why, ebitda: why, ebitda_margin: why, net_debt_to_ebitda: why, current_ratio: why, roic: why } };
  }
  if (s === 6798) {
    const why = "Pour une foncière (REIT), le résultat net est faussé par les amortissements : préférer FFO/AFFO (à extraire des publications) et LTV.";
    return { profile: "Foncière (REIT)", notRelevant: { net_margin: why, eps_growth: why, payout_ratio: why } };
  }
  return { profile: "Entreprise industrielle / commerciale / technologique", notRelevant: {} };
}

export function latest(series: Point[] | undefined): Point | undefined {
  if (!series) return undefined;
  for (let i = series.length - 1; i >= 0; i--) if (series[i].value != null) return series[i];
  return undefined;
}
