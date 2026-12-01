/**
 * Deterministic document analysis (no LLM): classification, period, units,
 * issuer, key figures, risks, extractive summary, tags and document diff.
 *
 * Rules: nothing is invented. Every item carries its page and the verbatim
 * passage it comes from; ambiguous items are flagged (`uncertain`) and the
 * competing values are kept in `alternatives`.
 *
 * Pure functions (no DB / I/O) so they can be reused and unit-tested.
 */
import type {
  Classification,
  DocDiff,
  DocSummary,
  DocType,
  FigureChange,
  FigureUnit,
  GuidanceChange,
  IssuerCandidate,
  IssuerMatch,
  KeyFigure,
  KeyFigureSource,
  MetricKey,
  ModifiedPassage,
  PageRef,
  ParsedTable,
  PeriodInfo,
  PeriodType,
  RiskCategory,
  RiskPassage,
  Scale,
  UnitsInfo,
} from "./types";
import {
  findNumbers,
  isYearToken,
  jaccard,
  lineAround,
  normalizeForMatch,
  normalizeWithMap,
  parseNumberDetailed,
  shingles,
  splitParagraphs,
  splitSentences,
  guessLanguage,
} from "./text";

export { flagSuspiciousInstructions } from "./safety";
export { parseNumber, parseNumberDetailed, guessLanguage } from "./text";

type PageLike = { page: number; text: string; label?: string };

const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const round2 = (x: number) => Math.round(x * 100) / 100;
const short = (s: string, n = 160) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

// ---------------------------------------------------------------------------
// Labels (French UI)
// ---------------------------------------------------------------------------

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  annual_report: "Rapport annuel",
  "10-K": "Rapport annuel 10-K",
  "10-Q": "Rapport trimestriel 10-Q",
  "8-K": "Rapport 8-K",
  "20-F": "Rapport annuel 20-F",
  universal_registration: "Document d'enregistrement universel",
  half_year_report: "Rapport financier semestriel",
  quarterly_report: "Publication trimestrielle",
  investor_presentation: "Présentation investisseurs",
  earnings_transcript: "Transcription de conférence de résultats",
  press_release: "Communiqué de presse",
  prospectus: "Prospectus",
  analyst_report: "Note d'analyste",
  market_study: "Étude de marché",
  financial_data: "Données financières",
  other: "Document",
};

export const METRIC_LABELS: Record<MetricKey, string> = {
  revenue: "Chiffre d'affaires",
  operating_income: "Résultat opérationnel",
  net_income: "Résultat net",
  eps_diluted: "BPA dilué",
  free_cash_flow: "Free cash flow",
  operating_cash_flow: "Flux de trésorerie opérationnel",
  capex: "Investissements (capex)",
  net_debt: "Dette nette",
  total_debt: "Dette brute",
  cash: "Trésorerie",
  equity: "Capitaux propres",
  total_assets: "Total actif",
  gross_margin: "Marge brute",
  operating_margin: "Marge opérationnelle",
  dividend_per_share: "Dividende par action",
};

const SCALE_FR: Record<Scale, string> = { units: "unités", thousands: "milliers", millions: "millions", billions: "milliards" };
const SCALE_FACTOR: Record<Scale, number> = { units: 1, thousands: 1e3, millions: 1e6, billions: 1e9 };

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

interface Rule {
  type: DocType;
  re: RegExp;
  /** weight when found in the first pages (cover) */
  w: number;
  /** weight when found anywhere else (0 = first pages only) */
  wBody?: number;
  /** count each occurrence (up to 5) instead of once */
  repeat?: boolean;
}

const CLASS_RULES: Rule[] = [
  { type: "10-K", re: /\bform\s+10-k\b/i, w: 8, wBody: 1 },
  { type: "10-K", re: /annual report pursuant to section 13 or 15\s*\(d\)/i, w: 6 },
  { type: "10-Q", re: /\bform\s+10-q\b/i, w: 8, wBody: 1 },
  { type: "10-Q", re: /quarterly report pursuant to section 13 or 15\s*\(d\)|for the quarterly period ended/i, w: 6 },
  { type: "8-K", re: /\bform\s+8-k\b/i, w: 8 },
  { type: "8-K", re: /current report pursuant to section 13 or 15\s*\(d\)/i, w: 6 },
  { type: "20-F", re: /\bform\s+20-f\b/i, w: 8, wBody: 1 },
  { type: "universal_registration", re: /document d['’]enregistrement universel|universal registration document/i, w: 8, wBody: 1 },
  { type: "universal_registration", re: /document de r[ée]f[ée]rence\b/i, w: 5 },
  { type: "half_year_report", re: /rapport financier semestriel|half[- ]year(?:ly)? (?:financial )?report|interim financial report|comptes (?:consolid[ée]s )?semestriels/i, w: 7, wBody: 1 },
  { type: "half_year_report", re: /premier semestre|first[- ]half|\bH1\s?20\d\d\b|\bS1\s?20\d\d\b/i, w: 2 },
  { type: "quarterly_report", re: /(?:premier|deuxi[èe]me|troisi[èe]me|quatri[èe]me) trimestre|(?:first|second|third|fourth) quarter|\bQ[1-4]\s?(?:FY)?\s?20\d\d\b|\bT[1-4]\s?20\d\d\b/i, w: 3, wBody: 0.5 },
  { type: "quarterly_report", re: /information financi[èe]re trimestrielle|quarterly (?:results|report|financial information)/i, w: 5 },
  { type: "annual_report", re: /rapport annuel|rapport financier annuel|annual report|integrated report|rapport int[ée]gr[ée]/i, w: 4, wBody: 0.5 },
  { type: "investor_presentation", re: /investor (?:day|presentation|update)|capital markets day|pr[ée]sentation (?:aux )?investisseurs|journ[ée]e investisseurs|roadshow/i, w: 6, wBody: 1 },
  { type: "earnings_transcript", re: /^\s*operator\s*:|^\s*op[ée]rateur\s*:/im, w: 4, wBody: 3, repeat: true },
  { type: "earnings_transcript", re: /earnings (?:conference )?call|conference call transcript|question-and-answer session|questions?-r[ée]ponses|transcript/i, w: 5, wBody: 1 },
  { type: "press_release", re: /communiqu[ée] de presse|press release|for immediate release|information r[ée]glement[ée]e/i, w: 6 },
  { type: "prospectus", re: /\bprospectus\b|note d['’]op[ée]ration|offering memorandum|base prospectus/i, w: 6, wBody: 0.5 },
  { type: "analyst_report", re: /price target|target price|objectif de cours|analyst certification|recommandation\s*:\s*(?:achat|vente|neutre|conserver)|rating\s*:\s*(?:buy|sell|hold|overweight|underweight|neutral|outperform)/i, w: 6, wBody: 2 },
  { type: "market_study", re: /[ée]tude de march[ée]|market (?:study|research|sizing)|taille du march[ée]|market size|\bCAGR\b|\bTCAC\b/i, w: 4, wBody: 1 },
];

/** Deterministic type detection from keywords in the first pages + filename hints. */
export function classifyDocument(pages: PageLike[], filename = ""): Classification {
  const scores = new Map<DocType, number>();
  const evidence = new Map<DocType, string[]>();
  const add = (t: DocType, w: number, ev: string) => {
    scores.set(t, (scores.get(t) ?? 0) + w);
    const arr = evidence.get(t) ?? [];
    if (arr.length < 4 && !arr.includes(ev)) arr.push(ev);
    evidence.set(t, arr);
  };
  const head = pages.slice(0, 3);
  const body = pages.slice(3, 60);
  for (const r of CLASS_RULES) {
    for (const p of head) {
      const text = p.text.slice(0, 20000);
      if (r.repeat) {
        const n = Math.min(5, [...text.matchAll(new RegExp(r.re.source, r.re.flags + "g"))].length);
        if (n) add(r.type, r.w * n, `p. ${p.page} : « ${r.re.exec(text)![0].trim()} » ×${n}`);
      } else {
        const m = r.re.exec(text);
        if (m) {
          add(r.type, r.w, `p. ${p.page} : « ${m[0].trim()} »`);
          break; // count a cover rule once
        }
      }
    }
    if (r.wBody) {
      let n = 0;
      let first: { page: number; m: string } | null = null;
      for (const p of body) {
        const m = r.re.exec(p.text);
        if (m) {
          n++;
          first ??= { page: p.page, m: m[0] };
          if (n >= 5) break;
        }
      }
      if (n && first) add(r.type, r.wBody * n, `p. ${first.page} : « ${first.m.trim()} »${n > 1 ? ` (+${n - 1} page(s))` : ""}`);
    }
  }
  // Filename hints
  const fn = normalizeForMatch(filename);
  const fnRules: [RegExp, DocType][] = [
    [/10-?k/, "10-K"],
    [/10-?q/, "10-Q"],
    [/8-?k/, "8-K"],
    [/20-?f/, "20-F"],
    [/\b(deu|urd)\b|enregistrement universel/, "universal_registration"],
    [/semestriel|half[- ]?year|\bh1\b|\bs1\b/, "half_year_report"],
    [/transcript|call/, "earnings_transcript"],
    [/communique|press[- ]release/, "press_release"],
    [/presentation|investor|cmd/, "investor_presentation"],
    [/rapport[- _]annuel|annual[- _]report/, "annual_report"],
    [/prospectus/, "prospectus"],
  ];
  for (const [re, t] of fnRules) if (re.test(fn)) add(t, 2, `nom de fichier : « ${filename} »`);
  if (/\.(xlsx|xlsm|csv|tsv)$/i.test(filename)) add("financial_data", 3, "fichier tableur");
  if (/\.pptx$/i.test(filename)) add("investor_presentation", 2, "fichier PowerPoint");

  // A 10-K/20-F/DEU usually also says "annual report": specific forms win.
  const specific: DocType[] = ["10-K", "10-Q", "8-K", "20-F", "universal_registration"];
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || specific.indexOf(b[0]) - specific.indexOf(a[0]));
  if (!ranked.length || ranked[0][1] < 2) return { docType: "other", confidence: 0.2, evidence: ["aucun indice de type reconnu"] };
  const [top, s1] = ranked[0];
  const s2 = ranked[1]?.[1] ?? 0;
  const confidence = round2(clamp((s1 / (s1 + s2)) * clamp(s1 / 8, 0.35, 1), 0.25, 0.97));
  return { docType: top, confidence, evidence: evidence.get(top) ?? [] };
}

// ---------------------------------------------------------------------------
// Period
// ---------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};
const MONTH_RE = Object.keys(MONTHS).join("|");
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

interface PeriodRule {
  re: RegExp;
  build: (m: RegExpExecArray) => Omit<PeriodInfo, "evidence"> | null;
}

// Patterns run on normalized text (lowercase, no accents).
const PERIOD_RULES: PeriodRule[] = [
  {
    re: new RegExp(`(?:pour |for )?the quarterly period ended (${MONTH_RE}) (\\d{1,2}),? (\\d{4})`),
    build: (m) => quarterFromEnd(Number(m[3]), MONTHS[m[1]], Number(m[2])),
  },
  {
    re: new RegExp(`(?:fiscal )?year ended (${MONTH_RE}) (\\d{1,2}),? (\\d{4})`),
    build: (m) => ({ fiscalYear: Number(m[3]), periodEnd: iso(Number(m[3]), MONTHS[m[1]], Number(m[2])), periodType: "FY", periodLabel: `Exercice ${m[3]}` }),
  },
  {
    re: new RegExp(`exercice (?:clos|cloture|arrete|se terminant) (?:le|au) (\\d{1,2})(?:er)? (${MONTH_RE}) (\\d{4})`),
    build: (m) => ({ fiscalYear: Number(m[3]), periodEnd: iso(Number(m[3]), MONTHS[m[2]], Number(m[1])), periodType: "FY", periodLabel: `Exercice ${m[3]}` }),
  },
  {
    re: new RegExp(`(six|three|nine) months ended (${MONTH_RE}) (\\d{1,2}),? (\\d{4})`),
    build: (m) => {
      const y = Number(m[4]);
      const end = iso(y, MONTHS[m[2]], Number(m[3]));
      if (m[1] === "six") return { fiscalYear: y, periodEnd: end, periodType: "H1", periodLabel: `S1 ${y}` };
      if (m[1] === "nine") return { fiscalYear: y, periodEnd: end, periodType: "9M", periodLabel: `9M ${y}` };
      return quarterFromEnd(y, MONTHS[m[2]], Number(m[3]));
    },
  },
  {
    re: /(premier|1er|second|deuxieme|2nd) semestre (\d{4})/,
    build: (m) => {
      const h: PeriodType = /premier|1er/.test(m[1]) ? "H1" : "H2";
      return { fiscalYear: Number(m[2]), periodType: h, periodLabel: `${h === "H1" ? "S1" : "S2"} ${m[2]}` };
    },
  },
  {
    re: /\b(?:h|s)([12])[ -]?(\d{4})\b|\b(first|second)[- ]half(?: of)?(?: fiscal)? (\d{4})/,
    build: (m) => {
      const n = m[1] ?? (m[3] === "first" ? "1" : "2");
      const y = Number(m[2] ?? m[4]);
      return { fiscalYear: y, periodType: n === "1" ? "H1" : "H2", periodLabel: `S${n} ${y}` };
    },
  },
  {
    re: /(premier|deuxieme|troisieme|quatrieme|first|second|third|fourth) (?:trimestre|quarter)(?: (?:de l'exercice |of fiscal |fiscal )?(\d{4}))?/,
    build: (m) => {
      if (!m[2]) return null;
      const q = { premier: 1, first: 1, deuxieme: 2, second: 2, troisieme: 3, third: 3, quatrieme: 4, fourth: 4 }[m[1]]!;
      return { fiscalYear: Number(m[2]), periodType: `Q${q}` as PeriodType, periodLabel: `T${q} ${m[2]}` };
    },
  },
  {
    re: /\b(?:q|t)([1-4])[ -]?(?:fy)?[ -]?(\d{4})\b/,
    build: (m) => ({ fiscalYear: Number(m[2]), periodType: `Q${m[1]}` as PeriodType, periodLabel: `T${m[1]} ${m[2]}` }),
  },
  {
    re: /(?:document d'enregistrement universel|rapport annuel|rapport financier annuel|annual report|integrated report|exercice|fiscal year|fiscal) (\d{4})\b/,
    build: (m) => ({ fiscalYear: Number(m[1]), periodType: "FY", periodLabel: `Exercice ${m[1]}` }),
  },
  {
    re: /(?:au|as of|at) (\d{1,2})(?:er)? (decembre|december) (\d{4})/,
    build: (m) => ({ fiscalYear: Number(m[3]), periodEnd: iso(Number(m[3]), 12, Number(m[1])), periodType: "FY", periodLabel: `Exercice ${m[3]}` }),
  },
];

function quarterFromEnd(y: number, month: number, day: number): Omit<PeriodInfo, "evidence"> {
  // Calendar quarter of the period end (fiscal quarters may differ → label only)
  const q = Math.ceil(month / 3);
  return { fiscalYear: y, periodEnd: iso(y, month, day), periodType: `Q${q}` as PeriodType, periodLabel: `Trimestre clos le ${iso(y, month, day)}` };
}

/** Detect the reporting period, preferring the first pages; evidence keeps the page and verbatim text. */
export function detectPeriod(pages: PageLike[]): PeriodInfo {
  const normed = pages.slice(0, 40).map((p) => ({ p, ...normalizeWithMap(p.text.slice(0, 30000)) }));
  const scopes = [normed.slice(0, 3), normed.slice(3)];
  for (const scope of scopes) {
    for (const rule of PERIOD_RULES) {
      for (const { p, norm, map } of scope) {
        const m = rule.re.exec(norm);
        if (!m) continue;
        const r = rule.build(m);
        if (!r || !r.fiscalYear || r.fiscalYear < 1950 || r.fiscalYear > 2100) continue;
        return { ...r, evidence: { page: p.page, text: lineAround(p.text, map[m.index], map[m.index + m[0].length - 1] + 1) } };
      }
    }
  }
  return {};
}

// ---------------------------------------------------------------------------
// Units & currency
// ---------------------------------------------------------------------------

const CURRENCY_HINTS: [RegExp, string][] = [
  [/dollars? canadiens?|canadian dollars?|c\$|\bcad\b/, "CAD"],
  [/dollars? australiens?|australian dollars?|a\$|\baud\b/, "AUD"],
  [/dollars? de hong kong|hong kong dollars?|hk\$|\bhkd\b/, "HKD"],
  [/€|\beuros?\b|\beur\b|\beuro\b/, "EUR"],
  [/\$|\bdollars?\b|\busd\b/, "USD"],
  [/£|livres? sterling|\blivres?\b|pounds? sterling|\bgbp\b|\bpence\b/, "GBP"],
  [/\bchf\b|francs? suisses?|swiss francs?/, "CHF"],
  [/¥|\byens?\b|\bjpy\b/, "JPY"],
  [/\bsek\b|couronnes? suedoises?|swedish kron/, "SEK"],
  [/\bdkk\b|couronnes? danoises?|danish kron/, "DKK"],
];

function currencyIn(s: string): string | undefined {
  for (const [re, c] of CURRENCY_HINTS) if (re.test(s)) return c;
  return undefined;
}

const SCALE_WORD: Record<string, Scale> = {
  milliers: "thousands", thousands: "thousands", thousand: "thousands", k: "thousands", "000": "thousands", "000s": "thousands", "'000": "thousands", keur: "thousands", "k€": "thousands",
  millions: "millions", million: "millions", m: "millions", mn: "millions", mio: "millions", meur: "millions", "m€": "millions", mm: "millions",
  milliards: "billions", milliard: "billions", billions: "billions", billion: "billions", md: "billions", mds: "billions", mrd: "billions", bn: "billions", "md€": "billions", "mds€": "billions",
};

// "Declaration" patterns (on normalized text). Group 1 = scale word.
const SCALE_DECL: RegExp[] = [
  /\ben (milliers|millions|milliards)\b(?: d'| de )?/g,
  /\ben (k|m|md|mds|mn|mio)\s?(?:€|\$|eur|usd|chf|£)/g,
  /\ben (keur|meur|k€|m€|md€|mds€)/g,
  /\(\s*(?:in |en )?(?:€|\$|£|eur|usd|chf|us\$)\s?(millions?|thousands?|billions?|m|mn|bn|k|'000|000s?)\s*\)/g,
  /\(\s*in (thousands|millions|billions)\b/g,
  /(?:^|[.:;] )in (thousands|millions|billions)\b/g,
  /(?:€|\$|£|eur|usd|dollars|euros) in (millions|thousands|billions)\b/g,
  /\bin (millions|thousands|billions) of (?:u\.s\. )?(?:dollars|euros|€|\$)/g,
];

interface ScaleHit {
  scale: Scale;
  currency?: string;
  index: number;
  length: number;
}

function scaleHits(normText: string): ScaleHit[] {
  const hits: ScaleHit[] = [];
  for (const re of SCALE_DECL) {
    re.lastIndex = 0;
    for (const m of normText.matchAll(re)) {
      const word = m[1].replace(/s$/, "") in SCALE_WORD ? m[1].replace(/s$/, "") : m[1];
      const scale = SCALE_WORD[word] ?? SCALE_WORD[m[1]];
      if (!scale) continue;
      const idx = m.index ?? 0;
      const ctx = normText.slice(Math.max(0, idx - 30), idx + m[0].length + 40);
      hits.push({ scale, currency: currencyIn(ctx), index: idx, length: m[0].length });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

/** Scale/currency declared on a single page (or table header). */
export function detectPageScale(text: string): { scale?: Scale; currency?: string } {
  const hits = scaleHits(normalizeForMatch(text.slice(0, 50000)).replace(/ ?\n ?/g, "\n"));
  if (!hits.length) return {};
  const counts = new Map<Scale, number>();
  for (const h of hits) counts.set(h.scale, (counts.get(h.scale) ?? 0) + 1);
  const scale = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { scale, currency: hits.find((h) => h.scale === scale && h.currency)?.currency };
}

/** Document-level units & currency ("(en millions d'euros)", "(in millions, except per share data)"). */
export function detectUnitsAndCurrency(pages: PageLike[]): UnitsInfo {
  const scaleCount = new Map<Scale, number>();
  const curCount = new Map<string, number>();
  let evidence: PageRef | undefined;
  let firstScale: Scale | undefined;
  for (const p of pages) {
    const { norm, map } = normalizeWithMap(p.text.slice(0, 80000));
    for (const h of scaleHits(norm)) {
      scaleCount.set(h.scale, (scaleCount.get(h.scale) ?? 0) + 1);
      if (h.currency) curCount.set(h.currency, (curCount.get(h.currency) ?? 0) + 1);
      if (!evidence) {
        firstScale = h.scale;
        evidence = { page: p.page, text: lineAround(p.text, map[h.index], map[h.index + h.length - 1] + 1) };
      }
    }
  }
  const out: UnitsInfo = {};
  if (scaleCount.size) {
    const ranked = [...scaleCount.entries()].sort((a, b) => b[1] - a[1]);
    out.units = ranked[0][0];
    if (ranked.length > 1) out.conflicting = true;
    if (firstScale !== out.units) {
      // evidence should illustrate the retained scale
      for (const p of pages) {
        const { norm, map } = normalizeWithMap(p.text.slice(0, 80000));
        const h = scaleHits(norm).find((x) => x.scale === out.units);
        if (h) {
          evidence = { page: p.page, text: lineAround(p.text, map[h.index], map[h.index + h.length - 1] + 1) };
          break;
        }
      }
    }
  }
  if (curCount.size) {
    const ranked = [...curCount.entries()].sort((a, b) => b[1] - a[1]);
    out.currency = ranked[0][0];
    if (ranked.length > 1 && ranked[1][1] >= ranked[0][1] * 0.5) out.conflicting = true;
  } else {
    // fallback: dominant currency symbol in the document
    const sym: Record<string, number> = { EUR: 0, USD: 0, GBP: 0 };
    for (const p of pages.slice(0, 200)) {
      sym.EUR += (p.text.match(/€|\bEUR\b/g) ?? []).length;
      sym.USD += (p.text.match(/\$|\bUSD\b/g) ?? []).length;
      sym.GBP += (p.text.match(/£|\bGBP\b/g) ?? []).length;
    }
    const ranked = Object.entries(sym).sort((a, b) => b[1] - a[1]);
    const total = ranked.reduce((s, [, n]) => s + n, 0);
    // only when one symbol clearly dominates (a declared currency always wins)
    if (ranked[0][1] >= 1 && ranked[0][1] / total >= 0.8) out.currency = ranked[0][0];
  }
  if (evidence) out.evidence = evidence;
  return out;
}

// ---------------------------------------------------------------------------
// Issuer
// ---------------------------------------------------------------------------

const LEGAL_SUFFIX =
  /\b(inc|incorporated|corp|corporation|co|company|cie|ltd|limited|plc|llc|lp|sa|s a|sas|sca|se|nv|n v|ag|spa|s p a|bv|ab|asa|oyj|holdings?|group|groupe|the|class [a-c]|de|del|new)\b/g;

export function normalizeCompanyName(name: string): string {
  return normalizeForMatch(name)
    .replace(/\/[a-z]{2}\/?/g, " ") // EDGAR state suffix "/DE/"
    .replace(/[.,&'()]/g, " ")
    .replace(LEGAL_SUFFIX, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Match the document against known companies (companies + ticker_directory).
 * Uses mention frequency in the first pages and filename.
 */
export function detectIssuer(pages: PageLike[], companies: IssuerCandidate[], filename = ""): IssuerMatch | null {
  const firstPages = pages.slice(0, 6);
  const text = " " + normalizeCompanyName(firstPages.map((p) => p.text.slice(0, 40000)).join("\n")) + " ";
  const cover = " " + normalizeCompanyName(firstPages.slice(0, 2).map((p) => p.text.slice(0, 6000)).join("\n")) + " ";
  const fn = " " + normalizeCompanyName(filename.replace(/[_-]+/g, " ").replace(/\.[a-z]+$/i, "")) + " ";

  let best: { c: IssuerCandidate; score: number; count: number; norm: string } | null = null;
  const seen = new Set<string>();
  for (const c of companies) {
    const norm = normalizeCompanyName(c.name);
    if (norm.length < 4 || seen.has(norm + "|" + (c.companyId ?? ""))) continue;
    seen.add(norm + "|" + (c.companyId ?? ""));
    const needle = ` ${norm} `;
    let count = 0;
    let at = text.indexOf(needle);
    while (at >= 0 && count < 50) {
      count++;
      at = text.indexOf(needle, at + needle.length - 1);
    }
    const inFile = fn.includes(needle);
    if (!count && !inFile) continue;
    const onCover = cover.includes(needle);
    // short single-word names ("target", "visa") need more evidence
    const singleWord = !norm.includes(" ");
    let score = Math.min(count, 20) + (onCover ? 4 : 0) + (inFile ? 4 : 0) + Math.min(norm.length, 30) / 10;
    if (singleWord && norm.length < 6) score -= 2;
    if (c.companyId) score += 0.5; // tracked companies win ties
    if (count < 2 && !onCover && !inFile) continue;
    if (!best || score > best.score || (score === best.score && norm.length > best.norm.length)) best = { c, score, count, norm };
  }
  if (best) {
    const page = firstPages.find((p) => normalizeCompanyName(p.text).includes(best!.norm))?.page;
    const confidence = round2(clamp(0.25 + best.score / 25, 0.3, 0.95));
    return {
      issuer: best.c.name,
      ticker: best.c.ticker,
      companyId: best.c.companyId,
      cik: best.c.cik,
      confidence,
      evidence: page ? { page, text: `${best.count} mention(s) dans les premières pages` } : undefined,
    };
  }
  // SEC cover page: the line above "(Exact name of registrant as specified in its charter)"
  for (const p of pages.slice(0, 3)) {
    const m = /([^\n]{2,120})\n\s*\(?exact name of registrant as specified in its charter\)?/i.exec(p.text);
    if (m) return { issuer: m[1].trim(), confidence: 0.6, evidence: { page: p.page, text: m[0].replace(/\s+/g, " ").trim() } };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Key figures
// ---------------------------------------------------------------------------

interface MetricDef {
  metric: MetricKey;
  unit: FigureUnit;
  patterns: RegExp[];
  /** patterns allowed in prose (stricter than table labels) */
  textPatterns?: RegExp[];
  exclude?: RegExp;
}

// All patterns run on normalized labels (lowercase, no accents, straight quotes).
const METRICS: MetricDef[] = [
  {
    metric: "revenue",
    unit: "currency",
    patterns: [/^(total )?(net )?revenues?\b/, /^chiffre d'affaires\b/, /^total (net )?sales\b/, /^net sales\b/, /^produits des activites ordinaires/, /^sales\b/, /^ventes( nettes)?$/],
    textPatterns: [/\bchiffre d'affaires\b/, /\b(total |net )?revenues?\b/, /\bnet sales\b/],
    exclude: /cost|cout|growth|croissance|per |par action|%|deferred|unearned|differe|backlog|days|share of|marketing|selling|commerciaux|variation|evolution|organique|organic|change|guidance|objectif/,
  },
  {
    metric: "operating_income",
    unit: "currency",
    patterns: [/^resultat operationnel courant\b/, /^resultat operationnel\b/, /^resultat d'exploitation\b/, /^(total )?operating income\b/, /^income from operations\b/, /^operating profit\b/, /^ebit\b/],
    textPatterns: [/\bresultat operationnel( courant)?\b/, /\bresultat d'exploitation\b/, /\boperating income\b/, /\boperating profit\b/],
    exclude: /margin|marge|%|before|avant|other|autres|per |par action|growth|croissance|ebitda/,
  },
  {
    metric: "net_income",
    unit: "currency",
    patterns: [/^resultat net,? part du groupe\b/, /^resultat net attribuable aux (actionnaires|proprietaires)/, /^net (income|earnings) attributable to [a-z.,&' -]*(shareholders|stockholders|owners|common)/, /^net (income|earnings|profit|loss|\(loss\) income|income \(loss\))\b/, /^resultat net\b/, /^benefice net\b/, /^perte nette\b/],
    textPatterns: [/\bresultat net( part du groupe)?\b/, /\bnet (income|earnings|profit)\b/, /\bbenefice net\b/],
    exclude: /minoritaires|non[- ]?controlling|ne donnant pas le controle|per share|par action|margin|marge|%|ajuste|adjusted|abandonnees|discontinued|growth|croissance|comprehensive|global/,
  },
  {
    metric: "eps_diluted",
    unit: "per_share",
    patterns: [/diluted (net )?(earnings|income|eps)[a-z ]*per (common |ordinary )?share/, /(earnings|income) per (common |ordinary )?share[^a-z]*(-|—|–|,|\()? ?diluted/, /^diluted eps\b/, /\beps\b.{0,5}dilu/, /resultat (net )?(part du groupe )?(dilue )?par action,? dilue/, /resultat (net )?dilue par action/, /benefice (net )?dilue par action/, /benefice (net )?par action,? dilue/, /^bpa dilue/],
    textPatterns: [/diluted (earnings|eps|net income) per share/, /(earnings|income) per (common )?share,? diluted/, /resultat net dilue par action/, /benefice (net )?(dilue )?par action dilue/, /\bbpa dilue\b/],
    exclude: /growth|croissance|%|ajuste|adjusted|continuing|poursuivies|weighted|moyen|nombre|number/,
  },
  {
    metric: "free_cash_flow",
    unit: "currency",
    patterns: [/free cash[- ]?flow/, /flux de tresorerie disponible/, /cash[- ]flow libre/, /^fcf\b/],
    exclude: /per share|par action|%|conversion|yield|rendement|margin|marge/,
  },
  {
    metric: "operating_cash_flow",
    unit: "currency",
    patterns: [/net cash (provided by|from|generated (by|from)|provided from|provided by \(used in\)) operating activities/, /cash (flows? )?(provided by|from|generated by|generated from) operating activities/, /flux (nets? )?de tresorerie (lies aux|genere par les|generes par les|provenant des|net des|nets? lies aux) activites operationnelles/, /flux (nets? )?de tresorerie (lies a l'|d')exploitation/, /cash flow from operations/, /^operating cash flow/],
    exclude: /%|per share|par action/,
  },
  {
    metric: "capex",
    unit: "currency",
    patterns: [/^capital expenditures?\b/, /^(purchases?|acquisitions?) of property,? (plant )?(and|&) equipment/, /^payments for (acquisition of )?property,? plant and equipment/, /^acquisitions? d'immobilisations corporelles( et incorporelles)?/, /^investissements (corporels et incorporels|operationnels|industriels)( nets?)?/, /^capex\b/],
    textPatterns: [/\bcapital expenditures?\b/, /\binvestissements (corporels et incorporels|operationnels|industriels)\b/, /\bcapex\b/],
    exclude: /%|ratio|sur chiffre|to sales|of sales/,
  },
  {
    metric: "net_debt",
    unit: "currency",
    patterns: [/^dette (financiere )?nette\b/, /^endettement (financier )?net\b/, /^net (financial )?debt\b/],
    textPatterns: [/\bdette (financiere )?nette\b/, /\bendettement (financier )?net\b/, /\bnet (financial )?debt\b/],
    exclude: /\/|ratio|ebitda|%|leverage|levier|gearing|sur capitaux|to equity/,
  },
  {
    metric: "total_debt",
    unit: "currency",
    patterns: [/^total debt\b/, /^total borrowings\b/, /^dette financiere brute\b/, /^endettement (financier )?brut\b/, /^dettes financieres (totales|brutes)\b/, /^gross debt\b/],
    exclude: /%|ratio|\//,
  },
  {
    metric: "cash",
    unit: "currency",
    patterns: [/^(total )?cash and cash equivalents\b/, /^tresorerie et equivalents de tresorerie\b/],
    exclude: /beginning|debut|ouverture|increase|decrease|variation|change|augmentation|diminution|effect|incidence|restricted|net of|nette des/,
  },
  {
    metric: "equity",
    unit: "currency",
    patterns: [/^total (shareholders'?|stockholders'?) equity\b/, /^total equity\b/, /^total (des )?capitaux propres\b/, /^capitaux propres,? part du groupe\b/, /^capitaux propres (totaux|consolides)\b/, /^capitaux propres$/],
    exclude: /and liabilities|et passifs|passifs et|return on|rentabilite|%|ratio|per share|par action|variation|statement|tableau/,
  },
  {
    metric: "total_assets",
    unit: "currency",
    patterns: [/^total assets\b/, /^total (de l')?actifs?\b/, /^total du bilan\b/],
    exclude: /return|rentabilite|%|current|courants|non-current|non courants/,
  },
  {
    metric: "gross_margin",
    unit: "currency",
    patterns: [/^gross margin\b/, /^marge brute\b/, /^gross profit\b/],
    textPatterns: [/\bgross margin\b/, /\bmarge brute\b/],
    exclude: /growth|croissance|variation/,
  },
  {
    metric: "operating_margin",
    unit: "percent",
    patterns: [/^(taux de )?marge operationnelle( courante)?\b/, /^operating margin\b/, /^marge d'exploitation\b/],
    textPatterns: [/\b(taux de )?marge operationnelle( courante)?\b/, /\boperating margin\b/],
    exclude: /variation|growth|croissance/,
  },
  {
    metric: "dividend_per_share",
    unit: "per_share",
    patterns: [/^dividendes? (propose |verse |ordinaire |net )?par action\b/, /^dividends? (declared |paid )?per (common |ordinary )?share\b/, /^dividende (propose|ordinaire)\b/],
    textPatterns: [/\bdividende (de |propose de |ordinaire de )?/, /\bdividends? (declared |paid )?per (common )?share\b/],
    exclude: /%|yield|rendement|payout|distribution|taux|ratio/,
  },
];

interface Candidate extends KeyFigureSource {
  metric: MetricKey;
  unit: FigureUnit;
  scale: Scale | null;
  scaleSource: "inline" | "table" | "page" | "document" | "none";
  currency?: string;
  period?: string;
  source: KeyFigure["source"];
  priority: number;
  ambiguous: boolean;
}

const TEXT_PATTERNS = new Map<MetricKey, RegExp[]>(
  METRICS.map((d) => [d.metric, d.textPatterns ?? d.patterns.map((p) => new RegExp(p.source.replace(/^\^/, "\\b").replace(/\$$/, "\\b")))]),
);

function matchMetric(normLabel: string, mode: "label" | "text"): { def: MetricDef; priority: number; index: number; length: number } | null {
  for (const def of METRICS) {
    const pats = mode === "text" ? TEXT_PATTERNS.get(def.metric)! : def.patterns;
    for (let i = 0; i < pats.length; i++) {
      const m = pats[i].exec(normLabel);
      if (!m) continue;
      if (def.exclude) {
        // exclusions apply to the whole label (table) or to the words right around the label (prose:
        // "cost of revenue", "revenue growth"); digits/% are ignored in prose ("revenue increased 8%")
        const scope =
          mode === "label"
            ? normLabel.replace(m[0], " ")
            : (normLabel.slice(Math.max(0, m.index - 16), m.index) + " " + normLabel.slice(m.index + m[0].length, m.index + m[0].length + 14)).replace(/[\d%]/g, " ");
        if (def.exclude.test(scope)) continue;
      }
      return { def, priority: i, index: m.index, length: m[0].length };
    }
  }
  return null;
}

const YEAR_IN = /\b(19[5-9]\d|20\d\d)\b/;

function headerYears(row: string[]): { years: number[]; labels: string[] } | null {
  const years: number[] = [];
  const labels: string[] = [];
  for (const c of row) {
    const t = c.trim();
    if (!t || t.length > 40) continue;
    const m = YEAR_IN.exec(t);
    // a header cell is short and mostly a date/period ("2025", "FY 2025", "31/12/2025", "S1 2025")
    if (m && t.replace(/[^\p{L}]/gu, "").length <= 14) {
      years.push(Number(m[1]));
      labels.push(t);
    }
  }
  return years.length ? { years, labels } : null;
}

/** Inline scale / currency next to a number in prose: "12,3 milliards d'euros", "$4.2 billion", "1 234 M€". */
function inlineContext(before: string, after: string): { scale?: Scale; currency?: string; percent: boolean; perShare: boolean } {
  const a = normalizeForMatch(after.slice(0, 40));
  const b = normalizeForMatch(before.slice(-12));
  const percent = /^\s*(%|pour ?cent|percent|pts?\b|points?\b|pb\b|bps\b)/.test(a);
  let scale: Scale | undefined;
  const sm = /^\s*(milliards?|milliers|millions?|mds?|mrd|md|bn|billions?|thousands?|mn|mio|m|k|keur|meur)(?=[\s€$£,.;:)]|$|d')/.exec(a);
  if (sm) scale = SCALE_WORD[sm[1]] ?? SCALE_WORD[sm[1].replace(/s$/, "")];
  const currency = currencyIn(a.slice(0, sm ? sm[0].length + 14 : 14)) ?? (/(€|\$|£|eur|usd|chf|gbp)\s?$/.test(b) ? currencyIn(b.slice(-5)) : undefined);
  const perShare = /^\s*(€|\$|euros?|dollars?)?\s*(par action|per share)/.test(a);
  return { scale, currency, percent, perShare };
}

interface NumericCell {
  raw: string;
  value: number;
  ambiguous: boolean;
  percent: boolean;
  currency?: string;
}

function numericCells(cells: string[], hint?: "fr" | "en"): NumericCell[] {
  const out: NumericCell[] = [];
  for (const c of cells) {
    const t = c.trim();
    if (!t) continue;
    const percent = /%/.test(t);
    const p = parseNumberDetailed(t.replace(/[€$£]/g, "").replace(/\s*%/, "").trim(), hint);
    const sym = /€/.test(t) ? "EUR" : /\$/.test(t) ? "USD" : /£/.test(t) ? "GBP" : undefined;
    if (p) out.push({ raw: t, value: p.value, ambiguous: p.ambiguous, percent, ...(sym ? { currency: sym } : {}) });
  }
  return out;
}

/** Drop a leading "note" reference (small integer) when it precedes real values. */
function dropNoteRef<T extends { raw: string; value: number }>(nums: T[], expected: number): T[] {
  if (nums.length >= 2 && nums.length > expected && /^\d{1,2}(\.\d)?$/.test(nums[0].raw) && nums[0].value <= 60) {
    const rest = nums.slice(1);
    if (rest.some((n) => Math.abs(n.value) > 100 || /[.,]/.test(n.raw))) return rest;
  }
  return nums;
}

interface ExtractOptions {
  docUnits?: UnitsInfo;
  period?: PeriodInfo;
  /** number-format hint for prose & PDF lines */
  lang?: "fr" | "en" | null;
  /** hint for structured tables (xlsx cells are JS-formatted → "en") */
  tableHint?: "fr" | "en";
}

/**
 * Extract key figures from tables (preferred), table-like text lines and prose.
 * One KeyFigure per metric at most; conflicting values are kept in `alternatives`
 * and flag the figure as uncertain.
 */
export function extractKeyFigures(pages: PageLike[], tables: ParsedTable[], opts: ExtractOptions = {}): KeyFigure[] {
  const cands: Candidate[] = [];
  const hint = opts.lang ?? undefined;
  const pageScale = new Map<number, { scale?: Scale; currency?: string }>();
  for (const p of pages) pageScale.set(p.page, detectPageScale(p.text));
  const docScale = opts.docUnits?.units ?? null;
  const docCurrency = opts.docUnits?.currency;
  const docPeriod = opts.period?.periodLabel ?? (opts.period?.fiscalYear ? String(opts.period.fiscalYear) : undefined);

  const resolveScale = (unit: FigureUnit, local?: { scale?: Scale; currency?: string }, pageNo?: number) => {
    if (unit !== "currency") return { scale: "units" as Scale, scaleSource: "inline" as const, currency: local?.currency ?? pageScale.get(pageNo!)?.currency ?? docCurrency };
    if (local?.scale) return { scale: local.scale, scaleSource: "table" as const, currency: local.currency ?? pageScale.get(pageNo!)?.currency ?? docCurrency };
    const ps = pageScale.get(pageNo!);
    if (ps?.scale) return { scale: ps.scale, scaleSource: "page" as const, currency: ps.currency ?? docCurrency };
    if (docScale) return { scale: docScale, scaleSource: "document" as const, currency: docCurrency };
    return { scale: null, scaleSource: "none" as const, currency: docCurrency };
  };

  // --- 1. structured tables ---
  for (const t of tables) {
    if (t.name?.startsWith("Faits iXBRL")) continue; // raw facts: tags, not labels
    const headerText = [t.name ?? "", ...t.rows.slice(0, 4).map((r) => r.join(" "))].join("\n");
    const local = detectPageScale(headerText);
    let header: { years: number[]; labels: string[] } | null = null;
    const prevLabels: string[] = [];
    for (const row of t.rows) {
      const h = headerYears(row);
      const labelIdx = row.findIndex((c) => /\p{L}{2,}/u.test(c) && !YEAR_IN.test(c.trim()) && parseNumberDetailed(c) === null);
      if (h && (labelIdx < 0 || h.years.length >= 2) && numericCells(row).filter((n) => !isYearToken(n.raw)).length === 0) {
        header = h;
        continue;
      }
      if (labelIdx < 0) continue;
      const label = row[labelIdx].trim();
      let norm = normalizeForMatch(label);
      // "Diluted" sub-row under an "Earnings per share" heading
      if (/^(diluted|dilue|dilue\(s\))$/.test(norm) && prevLabels.slice(-3).some((l) => /per share|par action/.test(l))) norm = "diluted eps";
      prevLabels.push(normalizeForMatch(label));
      const mm = matchMetric(norm, "label");
      if (!mm) continue;
      const expected = header?.years.length ?? 1;
      const rowText = row.slice(labelIdx + 1).join(" ");
      const rowGroups = (rowText.match(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d.,])/g) ?? []).length;
      const rowHint = opts.tableHint ?? (/[$£]/.test(rowText) || rowGroups >= 2 ? "en" : hint);
      let nums = numericCells(row.slice(labelIdx + 1), rowHint).filter((n) => !isYearToken(n.raw) || expected === 0);
      const wantPercent = mm.def.unit === "percent";
      nums = nums.filter((n) => (wantPercent ? true : !n.percent));
      nums = dropNoteRef(nums, expected);
      if (!nums.length) continue;
      let pick = 0;
      let period = docPeriod;
      if (header && nums.length >= header.years.length) {
        pick = header.years.indexOf(Math.max(...header.years));
        period = header.labels[pick];
      }
      const n = nums[pick];
      const unit: FigureUnit = mm.def.metric === "gross_margin" && n.percent ? "percent" : mm.def.unit === "percent" && !n.percent ? "currency" : mm.def.unit;
      if (mm.def.metric === "operating_margin" && unit !== "percent") continue;
      const sc = resolveScale(unit, local, t.page);
      if (n.currency) sc.currency = n.currency; // symbol written in the cell itself
      cands.push({
        metric: mm.def.metric,
        unit,
        label,
        value: n.value,
        rawText: short(row.filter((c) => c.trim()).join(" | "), 300),
        page: t.page,
        source: "table",
        priority: mm.priority,
        ambiguous: n.ambiguous,
        period,
        ...sc,
      });
    }
  }

  // --- 2. table-like lines & 3. prose ---
  for (const p of pages) {
    // number-format hint per page (annual reports mix FR and EN sections)
    const hint = guessLanguage(p.text) ?? opts.lang ?? undefined;
    const lines = p.text.split("\n");
    let lineHeader: number[] | null = null;
    const prevLines: string[] = [];
    for (const line of lines) {
      const l = line.trim();
      if (!l) continue;
      const before3 = prevLines.slice(-3);
      prevLines.push(normalizeForMatch(l));
      // header line made of years only: "2025 2024" / "2024 2025"
      const yearsOnly = l.match(/\b(19[5-9]\d|20\d\d)\b/g);
      if (yearsOnly && yearsOnly.length >= 2 && l.replace(/\b(19[5-9]\d|20\d\d)\b|[^\p{L}]/gu, "").length <= 12) {
        lineHeader = yearsOnly.map(Number);
        continue;
      }
      const lm = /^([^\d()\-−–$€£]{3,90}?)[\s:]*((?:[($€£-]|\d).*)$/u.exec(l);
      if (!lm) continue;
      const label = lm[1].replace(/[\s:.…$€£]+$/, "").trim();
      if (!/\p{L}{3,}/u.test(label)) continue;
      let normLabel = normalizeForMatch(label);
      // "Diluted" line under an "Earnings per share" heading
      if (/^(diluted|dilue)$/.test(normLabel) && before3.some((x) => /per share|par action/.test(x))) normLabel = "diluted eps";
      const rest = lm[2];
      // the remainder must be "mostly numbers" for the line to be a table row
      // "391,035" is ambiguous (FR decimal / EN thousands): decide per line
      const commaGroups = (rest.match(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d.,])/g) ?? []).length;
      const lineHint = /[$£]/.test(rest) || commaGroups >= 2 ? "en" : /€/.test(rest) && /\d,\d{1,2}(?!\d)/.test(rest) ? "fr" : hint;
      const toks = findNumbers(rest, lineHint);
      const leftovers = rest.replace(/\(?[-−–]?\s?[\d][\d\s  .,]*\)?/g, "").replace(/[\s%$€£()|—–\-*]|n\.?[sdma]\.?|nm|na/gi, "");
      if (!toks.length || leftovers.length > 6) continue;
      const mm = matchMetric(normLabel, "label");
      if (!mm) continue;
      const wantPercent = mm.def.unit === "percent";
      const lineCurrency = /€/.test(rest) ? "EUR" : /\$/.test(rest) ? "USD" : /£/.test(rest) ? "GBP" : undefined;
      const pctFlags = toks.map((tk) => /^\s*%/.test(rest.slice(tk.end)));
      let nums = toks.map((tk, i) => ({ ...tk, percent: pctFlags[i] })).filter((n) => (wantPercent ? n.percent : !n.percent) && !isYearToken(n.raw));
      nums = dropNoteRef(nums, lineHeader?.length ?? 1);
      if (!nums.length) continue;
      let pick = 0;
      let period = docPeriod;
      if (lineHeader && nums.length >= lineHeader.length) {
        pick = lineHeader.indexOf(Math.max(...lineHeader));
        period = String(lineHeader[pick]);
      }
      const n = nums[pick];
      const unit: FigureUnit = mm.def.metric === "gross_margin" && n.percent ? "percent" : mm.def.unit;
      cands.push({
        metric: mm.def.metric,
        unit,
        label,
        value: n.value,
        rawText: short(l, 300),
        page: p.page,
        source: "line",
        priority: mm.priority,
        ambiguous: n.ambiguous,
        period,
        ...resolveScale(unit, undefined, p.page),
        ...(lineCurrency ? { currency: lineCurrency } : {}),
      });
    }

    // prose sentences
    for (const s of splitSentences(p.text, 500)) {
      if (s.text.length < 20 || !/\d/.test(s.text)) continue;
      const norm = normalizeForMatch(s.text);
      const mm = matchMetric(norm, "text");
      if (!mm) continue;
      // locate the label in the original sentence via the normalized offset (same length modulo accents)
      const afterLabel = s.text.slice(Math.min(s.text.length, mm.index + mm.length));
      const window = afterLabel.slice(0, 140);
      const toks = findNumbers(window, /[$£]/.test(window) ? "en" : hint);
      for (const tk of toks) {
        if (isYearToken(tk.raw)) continue;
        const before = afterLabel.slice(Math.max(0, tk.index - 30), tk.index);
        const after = afterLabel.slice(tk.end);
        const ctx = inlineContext(before, after);
        const wantPercent = mm.def.unit === "percent" || (mm.def.metric === "gross_margin" && ctx.percent);
        if (ctx.percent !== wantPercent) continue;
        // skip deltas: "en hausse de 120 M€", "up 5%", "increased by $3 million"
        if (/(hausse|baisse|augmentation|diminution|progression|recul|croissance|variation|increase[ds]?|decrease[ds]?|up|down|growth|grew|declined?|rose|fell)\s+(de|of|by)?\s*[$€£]?\s*$/i.test(before)) continue;
        if (mm.def.unit === "currency" && !wantPercent && !ctx.scale && !ctx.currency) continue; // bare number in prose: too weak
        if (mm.def.unit === "per_share" && !ctx.currency && !ctx.perShare) continue;
        const unit: FigureUnit = wantPercent ? "percent" : mm.def.unit;
        const sc =
          unit === "currency"
            ? ctx.scale
              ? { scale: ctx.scale, scaleSource: "inline" as const, currency: ctx.currency ?? docCurrency }
              : { scale: null, scaleSource: "none" as const, currency: ctx.currency ?? docCurrency }
            : { scale: "units" as Scale, scaleSource: "inline" as const, currency: ctx.currency ?? docCurrency };
        const labelText = s.text.slice(mm.index, mm.index + mm.length);
        cands.push({
          metric: mm.def.metric,
          unit,
          label: labelText.trim() || METRIC_LABELS[mm.def.metric],
          value: tk.value,
          rawText: short(s.text, 400),
          page: p.page,
          source: "text",
          priority: mm.priority,
          ambiguous: tk.ambiguous,
          period: docPeriod,
          ...sc,
        });
        break; // first qualifying number after the label
      }
    }
  }
  return consolidate(cands);
}

const SOURCE_RANK: Record<KeyFigure["source"], number> = { table: 0, line: 1, text: 2 };
const SOURCE_CONF: Record<KeyFigure["source"], number> = { table: 0.8, line: 0.7, text: 0.55 };

function inUnits(c: { value: number; scale: Scale | null; unit: FigureUnit }): number | null {
  if (c.unit !== "currency") return c.value;
  return c.scale ? c.value * SCALE_FACTOR[c.scale] : null;
}

function sameValue(a: Candidate, b: Candidate): boolean {
  const va = inUnits(a);
  const vb = inUnits(b);
  if (va !== null && vb !== null) return Math.abs(va - vb) <= Math.max(Math.abs(va), Math.abs(vb)) * 0.005 + 1e-9;
  return a.value === b.value;
}

function consolidate(cands: Candidate[]): KeyFigure[] {
  const out: KeyFigure[] = [];
  for (const def of METRICS) {
    const all = cands.filter((c) => c.metric === def.metric);
    if (!all.length) continue;
    // best evidence tier: lowest (source, priority)
    all.sort((a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source] || a.priority - b.priority || a.page - b.page);
    const tierSource = all[0].source;
    const tierPriority = all[0].priority;
    const tier = all.filter((c) => c.source === tierSource && c.priority === tierPriority);
    // choose the value repeated most often across ALL candidates (consolidated totals recur)
    const groups: { rep: Candidate; members: Candidate[] }[] = [];
    for (const c of tier) {
      const g = groups.find((x) => sameValue(x.rep, c));
      if (g) g.members.push(c);
      else groups.push({ rep: c, members: [c] });
    }
    for (const g of groups) g.members.push(...all.filter((c) => !tier.includes(c) && sameValue(g.rep, c)));
    groups.sort((a, b) => b.members.length - a.members.length || a.rep.page - b.rep.page);
    const chosen = groups[0].rep;
    const agreeing = groups[0].members.length - 1;
    const conflicting = groups.length > 1; // different values for the same label wording
    const notes: string[] = [];
    if (chosen.unit === "currency" && chosen.scale === null) notes.push("Échelle (milliers / millions…) non indiquée dans le document");
    if (conflicting)
      notes.push(`Valeurs différentes pour le même libellé (p. ${[...new Set(groups.map((g) => g.rep.page))].slice(0, 6).join(", ")})`);
    if (chosen.ambiguous) notes.push(`Séparateur décimal ambigu dans « ${chosen.rawText.slice(0, 40)} »`);
    if (chosen.scaleSource === "document") notes.push("Échelle déduite de la mention générale du document");
    const lossLabel = /\b(loss|perte)\b/i.test(chosen.label) && chosen.value > 0;
    if (lossLabel) notes.push("Libellé « perte » avec une valeur positive : valeur reproduite telle qu'écrite, vérifier le signe");
    let confidence = SOURCE_CONF[chosen.source] + Math.min(0.15, agreeing * 0.05);
    if (notes.some((n) => n.startsWith("Échelle (milliers"))) confidence -= 0.25;
    if (conflicting) confidence -= 0.2;
    if (chosen.ambiguous) confidence -= 0.1;
    if (chosen.scaleSource === "document") confidence -= 0.05;
    const alternatives: KeyFigureSource[] = [];
    const seenAlt = new Set<string>();
    for (const c of all) {
      if (sameValue(chosen, c)) continue;
      const k = `${c.value}|${c.page}`;
      if (seenAlt.has(k)) continue;
      seenAlt.add(k);
      alternatives.push({ value: c.value, rawText: c.rawText, page: c.page, label: c.label });
      if (alternatives.length >= 6) break;
    }
    const kf: KeyFigure = {
      metric: def.metric,
      label: chosen.label,
      value: chosen.value,
      rawText: chosen.rawText,
      unit: chosen.unit,
      scale: chosen.scale,
      page: chosen.page,
      source: chosen.source,
      confidence: round2(clamp(confidence, 0.05, 0.97)),
      uncertain: (chosen.unit === "currency" && chosen.scale === null) || conflicting || chosen.ambiguous || lossLabel,
    };
    const v = inUnits(chosen);
    if (v !== null) kf.valueInUnits = v;
    if (chosen.currency) kf.currency = chosen.currency;
    if (chosen.period) kf.period = chosen.period;
    if (notes.length) kf.notes = notes;
    if (alternatives.length) kf.alternatives = alternatives;
    out.push(kf);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Risks
// ---------------------------------------------------------------------------

const RISK_TRIGGERS =
  /\brisques?\b|\brisks?\b|risk factors?|incertitud|uncertaint|\blitiges?\b|litigation|depreciation|impairment|covenants?|going concern|continuite d'exploitation|\bmenaces?\b|\bthreats?\b|adverse|defavorabl|pourrai(en)?t (avoir|affecter|entrainer|peser|impacter)|could (adversely|materially|negatively|harm)|may (adversely|materially|negatively|harm)|material weakness|faiblesse (significative|majeure)|contentieux|sanctions?/g;

const RISK_STRONG = /going concern|continuite d'exploitation|material weakness|faiblesse significative|covenant|could (have a )?material(ly)? adverse|significativement defavorable|depreciation (de l'ecart d'acquisition|du goodwill|significative)|impairment of goodwill|class action|defaut de paiement|default/;

const RISK_CATEGORIES: [RiskCategory, RegExp][] = [
  ["cyber", /cyber|data breach|piratage|ransomware|securite (informatique|des systemes)|information security|systemes d'information|it systems|donnees personnelles|personal data/g],
  ["climat", /climat|climate|carbon|carbone|emissions?|environnement|environmental|transition energetique|physical risk|risques? physiques?|biodiversit/g],
  ["change", /taux de change|risque de change|\bdevises?\b|currenc|exchange rates?|foreign exchange|\bfx\b/g],
  ["liquidité", /liquidit|covenants?|refinanc|going concern|continuite d'exploitation|financement|credit rating|notation|endettement|\bdebt\b|borrowing|emprunts?|maturit|echeance/g],
  ["juridique", /litiges?|litigation|\bproces\b|lawsuits?|legal proceedings?|contentieux|class actions?|enquetes?|investigations?|amendes?|\bfines?\b|propriete intellectuelle|intellectual property|patents?|brevets?/g],
  ["réglementaire", /reglementa|regulat|legislat|compliance|conformite|autorites?|antitrust|fiscal|\btax(es|ation)?\b|impots?|gdpr|rgpd|licen[cs]es?/g],
  ["géopolitique", /geopolit|guerres?|\bwars?\b|conflicts?|conflits?|tariffs?|droits de douane|ukraine|russi|chin[ae]|taiwan|middle east|moyen-orient|trade (tensions|restrictions|policies)|tensions commerciales|embargo/g],
  ["concurrence", /concurren|competit|market share|parts? de marche|pricing pressure|pression sur les prix|nouveaux entrants|new entrants/g],
  ["opérationnel", /operationnel|operational|supply chain|chaine d'approvisionnement|approvisionnement|qualite|quality|ruptures?|outages?|interruptions?|key personnel|personnel cle|talents?|fournisseurs?|suppliers?|production|cles? de voute|dependance/g],
  ["marché", /risque de marche|market risk|volatilit|demande|\bdemand\b|cycli|conjoncture|recession|macroeconom|inflation|taux d'interet|interest rates?|prix des matieres|commodit|consumer spending|consommation/g],
];

const isTocLine = (s: string) => /\.{5,}|…{2,}|\s\d{1,3}$/.test(s) && s.length < 160;

/** Sentence-level risk passages with page refs, deduplicated, scored and categorized (max ~40). */
export function extractRisks(pages: PageLike[], max = 40): RiskPassage[] {
  const cands: (RiskPassage & { sh: Set<string> })[] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    for (const s of splitSentences(p.text, 600)) {
      const text = s.text;
      if (text.length < 50 || text.split(" ").length < 8 || isTocLine(text)) continue;
      const norm = normalizeForMatch(text);
      const triggers = norm.match(RISK_TRIGGERS);
      if (!triggers) continue;
      // mostly numbers → table row, not a risk statement
      if ((text.match(/\d/g)?.length ?? 0) > text.length * 0.25) continue;
      const key = norm.replace(/[^a-z ]/g, "");
      if (seen.has(key)) continue;
      seen.add(key);
      const catHits: [RiskCategory, number, string[]][] = RISK_CATEGORIES.map(([c, re]) => {
        const m = norm.match(re) ?? [];
        return [c, m.length, m];
      });
      catHits.sort((a, b) => b[1] - a[1]);
      const category: RiskCategory = catHits[0][1] > 0 ? catHits[0][0] : "autre";
      let score = new Set(triggers).size * 2 + Math.min(4, catHits[0][1]) + (RISK_STRONG.test(norm) ? 4 : 0);
      if (text.length > 400) score -= 1;
      if (/forward-looking statements|declarations prospectives|informations prospectives|safe harbor/.test(norm)) score -= 4;
      if (score < 3) continue;
      const keywords = [...new Set([...triggers, ...catHits.filter((c) => c[1]).flatMap((c) => c[2])])].slice(0, 8);
      cands.push({ text, page: p.page, category, score, keywords, sh: shingles(text) });
    }
  }
  cands.sort((a, b) => b.score - a.score || a.page - b.page);
  const kept: typeof cands = [];
  for (const c of cands.slice(0, 600)) {
    if (kept.some((k) => jaccard(k.sh, c.sh) >= 0.8)) continue;
    kept.push(c);
    if (kept.length >= max) break;
  }
  return kept.map((k) => ({ text: k.text, page: k.page, category: k.category, score: k.score, keywords: k.keywords }));
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

const GUIDANCE_RE =
  /\bguidance\b|\bperspectives?\b|\bobjectifs?\b|\boutlook\b|\bexpects?\b|\bexpected to\b|\banticip|\bprevoi[ts]\b|\bprevoyons\b|\bforecast|\bambition\b|\bvise\b|\btargets?\b|\bcible\b|\bconfirm(e|s|ons)? (son|ses|its|our|notre|nos)\b|\brelev(e|ons) (son|ses|notre|nos)\b|\braises? (its|our|full-year)\b/;
const BOILERPLATE_RE = /forward-looking statements|declarations prospectives|informations prospectives|safe harbor|private securities litigation reform act|ne constituent pas des garanties/;
const HIGHLIGHT_RE =
  /\bhausse\b|\bbaisse\b|\bcroissance\b|\bprogression\b|\brecord\b|\bincrease[ds]?\b|\bgrew\b|\bgrowth\b|\bdecline[ds]?\b|\bdecrease[ds]?\b|\bup\b|\bdown\b|\ben (hausse|baisse|progression|recul)\b|\bameliore|\bimprove/;

/** Guidance / outlook sentences (forward-looking), excluding legal boilerplate. */
export function extractGuidance(pages: PageLike[], max = 8): PageRef[] {
  const out: (PageRef & { score: number })[] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    for (const s of splitSentences(p.text, 500)) {
      if (s.text.length < 40 || isTocLine(s.text)) continue;
      const norm = normalizeForMatch(s.text);
      if (!GUIDANCE_RE.test(norm) || BOILERPLATE_RE.test(norm)) continue;
      const key = norm.replace(/[^a-z0-9]/g, "");
      if (seen.has(key)) continue;
      seen.add(key);
      let score = 1;
      if (/\d/.test(s.text)) score += 1;
      if (/%|€|\$|millions?|milliards?|billion/.test(norm)) score += 1;
      if (/\b20\d\d\b/.test(norm)) score += 1;
      if (/guidance|outlook|perspectives|objectifs? (financiers|annuels|pour)/.test(norm)) score += 2;
      out.push({ page: p.page, text: s.text, score });
    }
  }
  out.sort((a, b) => b.score - a.score || a.page - b.page);
  return out.slice(0, max).map(({ page, text }) => ({ page, text })).sort((a, b) => a.page - b.page);
}

function extractHighlights(pages: PageLike[], max = 6): PageRef[] {
  const out: (PageRef & { score: number })[] = [];
  const n = pages.length || 1;
  const seen = new Set<string>();
  for (const p of pages) {
    for (const s of splitSentences(p.text, 400)) {
      if (s.text.length < 50 || isTocLine(s.text)) continue;
      const norm = normalizeForMatch(s.text);
      if (BOILERPLATE_RE.test(norm)) continue;
      if ((s.text.match(/\d/g)?.length ?? 0) > s.text.length * 0.3 || findNumbers(s.text).length >= 6) continue; // table residue
      let score = 0;
      if (/\d/.test(s.text) && /%|€|\$|£|millions?|milliards?|billions?|\bm€|\bmd€/.test(norm)) score += 2;
      if (HIGHLIGHT_RE.test(norm)) score += 2;
      if (matchMetric(norm, "text")) score += 2;
      if (p.page <= Math.max(3, n * 0.2)) score += 1;
      if (RISK_TRIGGERS.test(norm)) score -= 2;
      RISK_TRIGGERS.lastIndex = 0;
      if (score < 4) continue;
      const key = norm.replace(/[^a-z0-9]/g, "");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ page: p.page, text: s.text, score });
    }
  }
  out.sort((a, b) => b.score - a.score || a.page - b.page);
  return out.slice(0, max).map(({ page, text }) => ({ page, text })).sort((a, b) => a.page - b.page);
}

export interface SummaryInput {
  pages: PageLike[];
  classification?: Classification;
  period?: PeriodInfo;
  units?: UnitsInfo;
  issuer?: IssuerMatch | null;
  keyFigures?: KeyFigure[];
  risks?: RiskPassage[];
  guidance?: PageRef[];
}

/** Structured extractive summary: every point is a verbatim sentence with its page. */
export function buildSummary(input: SummaryInput): DocSummary {
  const { pages, classification, period, units, issuer } = input;
  const parts: string[] = [];
  const typeLabel = classification && classification.docType !== "other" ? DOC_TYPE_LABELS[classification.docType] : "Document";
  parts.push(issuer ? `${typeLabel} — ${issuer.issuer}` : typeLabel);
  if (period?.periodLabel) parts.push(period.periodEnd ? `${period.periodLabel} (clôture ${period.periodEnd})` : period.periodLabel);
  let overview = parts.join(", ") + ".";
  overview += ` ${pages.length} page${pages.length > 1 ? "s" : ""} analysée${pages.length > 1 ? "s" : ""}.`;
  if (units?.units || units?.currency) {
    const u = units.units ? SCALE_FR[units.units] : "";
    const where = units.evidence ? ` (p. ${units.evidence.page})` : "";
    overview += ` Montants déclarés${u ? ` en ${u}` : ""}${units.currency ? ` ${u ? "de " : "en "}${units.currency}` : ""}${where}.`;
  }
  if (classification && classification.confidence < 0.5) overview += " Type de document incertain.";
  const keyFigures = input.keyFigures ?? [];
  const risks = (input.risks ?? []).slice(0, 5);
  return {
    method: "extractive",
    overview,
    highlights: extractHighlights(pages),
    guidance: input.guidance ?? extractGuidance(pages),
    keyFigures,
    risks,
    detection: { classification, period, units, issuer: issuer ?? null },
  };
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

const THEMES: [string, RegExp, number][] = [
  ["IA", /intelligence artificielle|artificial intelligence|\bia generative\b|generative ai|\bgenai\b|machine learning|\bllms?\b/g, 2],
  ["semi-conducteurs", /semi-?conducteurs?|semiconductors?|\bwafers?\b|\bfonderies?\b|\bfoundry\b|\bpuces?\b|\bchips?\b/g, 3],
  ["luxe", /\bluxe\b|\bluxury\b|maroquinerie|haute couture|joaillerie|jewel(le)?ry|\bmontres\b|\bwatches\b/g, 3],
  ["dette", /\bdette\b|endettement|\bdebt\b|refinanc|obligataire|\bbonds?\b/g, 5],
  ["dividende", /\bdividendes?\b|\bdividends?\b/g, 3],
  ["rachat d'actions", /rachats? d'actions|share (buyback|repurchase)s?|buybacks?|repurchases? of (our )?(common )?(stock|shares)/g, 2],
  ["acquisitions", /\bacquisitions? de\b|\bacquired\b|fusions?|\bmergers?\b|cessions?|divestiture/g, 3],
  ["cloud", /\bcloud\b|\bsaas\b|data ?cent(er|re)s?|centres? de donnees/g, 3],
  ["énergie", /\benergie\b|\benergy\b|\bpetrole\b|\boil\b|\bgaz\b|natural gas|renouvelables?|renewables?/g, 4],
  ["climat", /climat|climate|decarbonation|net zero|neutralite carbone/g, 3],
  ["santé", /pharmaceut|biotech|\bsante\b|healthcare|clinical trials?|essais cliniques/g, 3],
  ["banque", /\bbanque\b|\bbanking\b|\bcet1\b|produit net bancaire|net interest income/g, 3],
  ["automobile", /automobile|\bautomotive\b|vehicules? electriques?|electric vehicles?/g, 3],
  ["défense", /\bdefense\b|\bdefence\b|armement|aeronautique|aerospace/g, 3],
];

export function autoTags(input: {
  classification?: Classification;
  period?: PeriodInfo;
  issuer?: IssuerMatch | null;
  units?: UnitsInfo;
  pages: PageLike[];
}): string[] {
  const tags: string[] = [];
  if (input.classification && input.classification.docType !== "other") tags.push(DOC_TYPE_LABELS[input.classification.docType]);
  if (input.period?.fiscalYear) tags.push(String(input.period.fiscalYear));
  if (input.period?.periodType && input.period.periodType !== "FY") tags.push(input.period.periodType === "H1" ? "S1" : input.period.periodType === "H2" ? "S2" : input.period.periodType);
  if (input.issuer?.ticker) tags.push(input.issuer.ticker.toUpperCase());
  else if (input.issuer?.issuer) tags.push(input.issuer.issuer);
  if (input.units?.currency) tags.push(input.units.currency);
  const norm = normalizeForMatch(input.pages.map((p) => p.text.slice(0, 50000)).join("\n").slice(0, 2_000_000));
  const ai = (input.pages.map((p) => p.text).join(" ").match(/\bAI\b|\bIA\b/g) ?? []).length; // case-sensitive acronyms
  for (const [tag, re, min] of THEMES) {
    const n = (norm.match(re) ?? []).length + (tag === "IA" ? ai : 0);
    if (n >= min) tags.push(tag);
  }
  return [...new Set(tags)];
}

// ---------------------------------------------------------------------------
// Diff between two publications
// ---------------------------------------------------------------------------

export interface DiffSide {
  documentId?: number;
  label?: string;
  pages: PageLike[];
  keyFigures?: KeyFigure[];
  risks?: RiskPassage[];
  guidance?: PageRef[];
}

/**
 * Compare two publications (e.g. consecutive annual reports): figures, new /
 * removed risks, guidance changes and significantly reworded paragraphs.
 * Page references are kept on both sides.
 */
export function diffDocuments(docA: DiffSide, docB: DiffSide): DocDiff {
  const figsA = docA.keyFigures ?? extractKeyFigures(docA.pages, [], { docUnits: detectUnitsAndCurrency(docA.pages) });
  const figsB = docB.keyFigures ?? extractKeyFigures(docB.pages, [], { docUnits: detectUnitsAndCurrency(docB.pages) });
  const figures: FigureChange[] = [];
  const side = (f: KeyFigure) => ({ value: f.value, rawText: f.rawText, page: f.page, label: f.label, scale: f.scale, unit: f.unit, period: f.period });
  for (const def of METRICS) {
    const a = figsA.find((f) => f.metric === def.metric);
    const b = figsB.find((f) => f.metric === def.metric);
    if (!a && !b) continue;
    const fc: FigureChange = { metric: def.metric, label: b?.label ?? a!.label, old: a ? side(a) : null, new: b ? side(b) : null, change: null, changePct: null, comparable: false };
    if (a && b) {
      const va = a.unit === "currency" ? a.valueInUnits : a.value;
      const vb = b.unit === "currency" ? b.valueInUnits : b.value;
      if (a.unit === b.unit && va !== undefined && vb !== undefined && (!a.currency || !b.currency || a.currency === b.currency)) {
        fc.comparable = true;
        const factor = b.unit === "currency" && b.scale ? SCALE_FACTOR[b.scale] : 1;
        fc.change = round2((vb - va) / factor);
        fc.changePct = va !== 0 ? round2(((vb - va) / Math.abs(va)) * 100) : null;
        if (a.uncertain || b.uncertain) fc.note = "Au moins une des deux valeurs est incertaine";
      } else {
        fc.note = a.unit !== b.unit ? "Unités différentes" : a.currency !== b.currency ? "Devises différentes" : "Échelle inconnue : comparaison impossible";
      }
    } else fc.note = a ? "Absent du document B" : "Absent du document A";
    figures.push(fc);
  }

  const risksA = docA.risks ?? extractRisks(docA.pages, 200);
  const risksB = docB.risks ?? extractRisks(docB.pages, 200);
  const shA = risksA.map((r) => shingles(r.text));
  const shB = risksB.map((r) => shingles(r.text));
  const maxSim = (sh: Set<string>, pool: Set<string>[]) => pool.reduce((m, x) => Math.max(m, jaccard(sh, x)), 0);
  const newRisks = risksB.filter((_, i) => maxSim(shB[i], shA) < 0.5);
  const removedRisks = risksA.filter((_, i) => maxSim(shA[i], shB) < 0.5);

  const gA = docA.guidance ?? extractGuidance(docA.pages, 30);
  const gB = docB.guidance ?? extractGuidance(docB.pages, 30);
  const guidance: GuidanceChange[] = [];
  const gShA = gA.map((g) => shingles(g.text));
  const matchedA = new Set<number>();
  for (const g of gB) {
    const sh = shingles(g.text);
    let best = -1;
    let bestSim = 0;
    gShA.forEach((x, i) => {
      const s = jaccard(sh, x);
      if (s > bestSim) {
        bestSim = s;
        best = i;
      }
    });
    // guidance sentences on the same topic share little wording once figures change:
    // a lower threshold (0.3) pairs them as "modified" rather than added + removed
    if (bestSim >= 0.9) matchedA.add(best);
    else if (bestSim >= 0.3 && !matchedA.has(best)) {
      matchedA.add(best);
      guidance.push({ kind: "modified", a: gA[best], b: g, similarity: round2(bestSim) });
    } else guidance.push({ kind: "added", b: g });
  }
  gA.forEach((g, i) => !matchedA.has(i) && guidance.push({ kind: "removed", a: g }));

  return {
    method: "deterministic",
    a: { documentId: docA.documentId, label: docA.label },
    b: { documentId: docB.documentId, label: docB.label },
    figures,
    newRisks,
    removedRisks,
    guidance,
    modifiedPassages: modifiedParagraphs(docA.pages, docB.pages),
  };
}

/** Paragraph pairs with Jaccard similarity in [0.5, 0.9): same topic, materially reworded. */
function modifiedParagraphs(pagesA: PageLike[], pagesB: PageLike[], max = 50): ModifiedPassage[] {
  const paras = (pages: PageLike[]) => {
    const out: (PageRef & { sh: Set<string> })[] = [];
    for (const p of pages) {
      let ps = splitParagraphs(p.text);
      // PDFs rarely have blank lines: fall back to sentence windows
      if (ps.length <= 1) ps = splitSentences(p.text, 800);
      for (const s of ps) if (s.text.length >= 80 && !isTocLine(s.text)) out.push({ page: p.page, text: s.text, sh: shingles(s.text) });
      if (out.length > 5000) break;
    }
    return out;
  };
  const A = paras(pagesA);
  const B = paras(pagesB);
  // inverted index on shingles to avoid the O(n·m) all-pairs scan
  const index = new Map<string, number[]>();
  A.forEach((a, i) => a.sh.forEach((s) => {
    const arr = index.get(s);
    if (arr) arr.push(i);
    else index.set(s, [i]);
  }));
  const out: ModifiedPassage[] = [];
  const usedA = new Set<number>();
  for (const b of B) {
    // candidates = paragraphs of A sharing one of b's rarest shingles (a pair with
    // Jaccard >= 0.5 shares most shingles, so it necessarily shares rare ones)
    const rare = [...b.sh]
      .map((s) => index.get(s))
      .filter((arr): arr is number[] => !!arr)
      .sort((x, y) => x.length - y.length)
      .slice(0, 8);
    const cand = new Set<number>();
    for (const arr of rare) for (const i of arr.slice(0, 300)) cand.add(i);
    let best = -1;
    let bestSim = 0;
    for (const i of cand) {
      const s = jaccard(A[i].sh, b.sh);
      if (s > bestSim) {
        bestSim = s;
        best = i;
      }
    }
    if (best >= 0 && bestSim >= 0.5 && bestSim < 0.9 && !usedA.has(best)) {
      usedA.add(best);
      out.push({ a: { page: A[best].page, text: A[best].text }, b: { page: b.page, text: b.text }, similarity: round2(bestSim) });
    }
  }
  out.sort((x, y) => x.similarity - y.similarity);
  return out.slice(0, max);
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export interface FullAnalysis {
  classification: Classification;
  period: PeriodInfo;
  units: UnitsInfo;
  issuer: IssuerMatch | null;
  keyFigures: KeyFigure[];
  risks: RiskPassage[];
  guidance: PageRef[];
  summary: DocSummary;
  tags: string[];
  language: "fr" | "en" | null;
}

/** Run the whole deterministic analysis on parsed pages/tables. */
export function analyzeDocument(input: {
  pages: PageLike[];
  tables: ParsedTable[];
  filename: string;
  companies?: IssuerCandidate[];
  /** number-format hint for structured tables (xlsx → "en") */
  tableHint?: "fr" | "en";
}): FullAnalysis {
  const { pages, tables, filename } = input;
  const language = guessLanguageOf(pages);
  const classification = classifyDocument(pages, filename);
  const period = detectPeriod(pages);
  const units = detectUnitsAndCurrency(pages);
  const issuer = input.companies?.length ? detectIssuer(pages, input.companies, filename) : detectIssuer(pages, [], filename);
  const keyFigures = extractKeyFigures(pages, tables, { docUnits: units, period, lang: language, tableHint: input.tableHint });
  const risks = extractRisks(pages);
  const guidance = extractGuidance(pages);
  const summary = buildSummary({ pages, classification, period, units, issuer, keyFigures, risks, guidance });
  const tags = autoTags({ classification, period, issuer, units, pages });
  return { classification, period, units, issuer, keyFigures, risks, guidance, summary, tags, language };
}

function guessLanguageOf(pages: PageLike[]): "fr" | "en" | null {
  let acc = "";
  for (const p of pages) {
    acc += p.text + "\n";
    if (acc.length > 100_000) break;
  }
  return guessLanguage(acc);
}
