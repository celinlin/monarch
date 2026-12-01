/**
 * Pure text utilities shared by the document pipeline (no I/O, no DB).
 * Kept free of "server-only" so they are trivially unit-testable.
 */

const SPACES = /[     ]/g;

export function stripDiacritics(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Lowercase, no accents, typographic quotes/spaces normalized, single spaces. */
export function normalizeForMatch(s: string): string {
  return stripDiacritics(s)
    .toLowerCase()
    .replace(/[’`´]/g, "'")
    .replace(SPACES, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Same normalization as normalizeForMatch (without the final trim) plus an
 * index map: `map[i]` is the offset in the original string of normalized char i.
 * Lets us report verbatim evidence for matches found on normalized text.
 */
export function normalizeWithMap(s: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (/\s/.test(c) || c === "\u00a0" || c === "\u202f") {
      if (norm.endsWith(" ")) continue;
      norm += " ";
      map.push(i);
      continue;
    }
    const out = /[’`´]/.test(c) ? "'" : stripDiacritics(c).toLowerCase();
    for (const o of out) {
      norm += o;
      map.push(i);
    }
  }
  return { norm, map };
}

/** The original line containing [start, end) (capped to ~maxLen chars around the match). */
export function lineAround(original: string, start: number, end: number, maxLen = 220): string {
  let s = original.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  let e = original.indexOf("\n", end);
  if (e < 0) e = original.length;
  if (end - start < maxLen) {
    const pad = Math.floor((maxLen - (end - start)) / 2);
    s = Math.max(s, start - pad);
    e = Math.min(e, end + pad);
  }
  return original.slice(s, e).replace(/\s+/g, " ").trim();
}

/** Collapse whitespace but keep line breaks (one per line, no blank-line runs > 1). */
export function tidyText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+\n/g, "\n")
    .replace(/[ \t\f\v]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Sentences & paragraphs
// ---------------------------------------------------------------------------

export interface Span {
  text: string;
  start: number;
  end: number;
}

/**
 * Split text into sentences, keeping offsets. Line breaks inside a paragraph
 * are treated as spaces (PDF text often wraps lines); a blank line or a line
 * that looks like a table row ends the sentence.
 */
export function splitSentences(text: string, maxLen = 600): Span[] {
  const out: Span[] = [];
  // Boundaries: sentence punctuation followed by space + uppercase/quote/digit,
  // or blank line, or end of text.
  const re = /([.!?;:])(?=\s+["«“(]?[A-ZÀ-ÖØ-Þ0-9])|\n\s*\n/g;
  let last = 0;
  const push = (s: number, e: number) => {
    // trim while keeping offsets
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e - s < 2) return;
    if (e - s > maxLen) {
      // very long "sentence" (tables flattened, lists): cut on line breaks
      let cs = s;
      while (cs < e) {
        let ce = Math.min(e, cs + maxLen);
        if (ce < e) {
          const nl = text.lastIndexOf("\n", ce);
          if (nl > cs + maxLen / 3) ce = nl;
          else {
            const sp = text.lastIndexOf(" ", ce);
            if (sp > cs + maxLen / 3) ce = sp;
          }
        }
        const t = text.slice(cs, ce).trim();
        if (t.length >= 2) out.push({ text: t.replace(/\s+/g, " "), start: cs, end: ce });
        cs = ce;
        while (cs < e && /\s/.test(text[cs])) cs++;
      }
      return;
    }
    out.push({ text: text.slice(s, e).replace(/\s+/g, " "), start: s, end: e });
  };
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m[1] ? m.index + 1 : m.index;
    push(last, end);
    last = m.index + m[0].length;
  }
  push(last, text.length);
  return out;
}

/** Paragraphs (blank-line separated; falls back to lines when there are none). */
export function splitParagraphs(text: string): Span[] {
  const out: Span[] = [];
  const re = /\n\s*\n/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const push = (s: number, e: number) => {
    const t = text.slice(s, e).trim();
    if (t) out.push({ text: t.replace(/\s+/g, " "), start: s, end: e });
  };
  while ((m = re.exec(text))) {
    push(last, m.index);
    last = m.index + m[0].length;
  }
  push(last, text.length);
  return out;
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export interface ParsedNumber {
  value: number;
  /** True when the separator interpretation was a guess (e.g. "1,234" without context). */
  ambiguous: boolean;
  negative: boolean;
}

/**
 * Parse a number written in French or English style.
 *  - "1 234,5", "1 234,5", "1.234.567,8" (FR / continental)
 *  - "1,234.5", "1,234" (EN)
 *  - "(1 234)", "-12,5", "−12.5" → negative
 *  - currency symbols, "%" and trailing scale letters are ignored.
 * `hint` breaks ties for a single separator followed by exactly 3 digits.
 * Returns null when the text is not a number.
 */
export function parseNumberDetailed(raw: string, hint?: "fr" | "en"): ParsedNumber | null {
  let s = raw.replace(SPACES, " ").trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^[€$£¥]|[€$£¥%]$/g, "").replace(/^(eur|usd|chf|gbp)\s*/i, "").replace(/\s*(eur|usd|chf|gbp)$/i, "").trim();
  if (/^[-−–]/.test(s)) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) s = s.slice(1).trim();
  s = s.replace(/^[€$£¥]\s*/, "");
  // digits with optional space-grouping, commas, dots
  if (!/^\d[\d ,.]*$/.test(s) || /[ ,.]$/.test(s)) return null;
  // spaces are always thousands separators (FR); validate grouping
  if (s.includes(" ")) {
    if (!/^\d{1,3}( \d{3})+([.,]\d+)?$/.test(s)) return null;
    s = s.replace(/ /g, "");
  }
  let ambiguous = false;
  const commas = (s.match(/,/g) ?? []).length;
  const dots = (s.match(/\./g) ?? []).length;
  let norm: string;
  if (commas && dots) {
    // the last separator is the decimal one
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) norm = s.replace(/\./g, "").replace(",", ".");
    else norm = s.replace(/,/g, "");
    if ((s.lastIndexOf(",") > s.lastIndexOf(".") ? commas : dots) > 1) return null;
  } else if (commas) {
    if (commas > 1) {
      if (!/^\d{1,3}(,\d{3})+$/.test(s)) return null;
      norm = s.replace(/,/g, "");
    } else if (/^\d{1,3},\d{3}$/.test(s)) {
      // "1,234": EN thousands or FR decimal → use hint, flag ambiguity
      ambiguous = !hint;
      norm = hint === "fr" ? s.replace(",", ".") : s.replace(",", "");
    } else norm = s.replace(",", ".");
  } else if (dots) {
    if (dots > 1) {
      if (!/^\d{1,3}(\.\d{3})+$/.test(s)) return null;
      norm = s.replace(/\./g, "");
    } else if (/^\d{1,3}\.\d{3}$/.test(s)) {
      // "1.234": EN decimal or continental thousands
      ambiguous = hint !== "en";
      norm = s;
    } else norm = s;
  } else norm = s;
  const v = Number(norm);
  if (!Number.isFinite(v)) return null;
  return { value: negative ? -v : v, ambiguous, negative };
}

export function parseNumber(raw: string, hint?: "fr" | "en"): number | null {
  return parseNumberDetailed(raw, hint)?.value ?? null;
}

/**
 * Regex for numeric tokens inside running text: grouped thousands (space, nbsp,
 * comma, dot), decimals, optional parentheses / minus. Use with matchAll.
 */
export const NUMBER_TOKEN =
  /(?<![\w.,])\(?[-−–]?\s?(?:\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\)?(?![\d])/g;

export interface NumberToken {
  raw: string;
  value: number;
  index: number;
  end: number;
  ambiguous: boolean;
}

export function findNumbers(text: string, hint?: "fr" | "en"): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of text.matchAll(NUMBER_TOKEN)) {
    let raw = m[0];
    // unbalanced parenthesis (e.g. "(note 4") → drop it
    if (raw.startsWith("(") !== raw.endsWith(")")) raw = raw.replace(/^\(|\)$/g, "");
    const p = parseNumberDetailed(raw.replace(/^([-−–])\s/, "$1"), hint);
    if (!p) continue;
    const index = (m.index ?? 0) + m[0].indexOf(raw);
    out.push({ raw, value: p.value, index, end: index + raw.length, ambiguous: p.ambiguous });
  }
  return out;
}

/** 4-digit integer that looks like a calendar year. */
export function isYearToken(raw: string): boolean {
  return /^(19[5-9]\d|20\d\d|2100)$/.test(raw.trim());
}

// ---------------------------------------------------------------------------
// Similarity
// ---------------------------------------------------------------------------

export function words(s: string): string[] {
  return normalizeForMatch(s).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Word n-gram shingles of a normalized sentence. */
export function shingles(s: string, n = 2): Set<string> {
  const w = words(s);
  const out = new Set<string>();
  if (w.length < n) {
    if (w.length) out.add(w.join(" "));
    return out;
  }
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) if (big.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------

const FR_WORDS = new Set(["le", "la", "les", "des", "du", "et", "est", "une", "dans", "pour", "par", "sur", "au", "aux", "avec", "qui", "que", "ce", "cette", "sont", "nous", "été"]);
const EN_WORDS = new Set(["the", "and", "of", "to", "in", "is", "for", "on", "with", "that", "by", "as", "are", "was", "we", "our", "this", "from", "be", "which"]);

export function guessLanguage(text: string): "fr" | "en" | null {
  const w = text.slice(0, 200_000).toLowerCase().match(/[a-zàâçéèêëîïôûùüÿœ]+/g) ?? [];
  let fr = 0;
  let en = 0;
  for (const x of w) {
    if (FR_WORDS.has(x)) fr++;
    else if (EN_WORDS.has(x)) en++;
  }
  if (fr + en < 5) return null;
  return fr >= en ? "fr" : "en";
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
