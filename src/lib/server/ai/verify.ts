import type { AnswerBlock } from "@/lib/ai-types";

/** Parse numbers as written in French or English prose ("1 234,5", "12.3", "45 %", "3,2 Md€"). */
export function extractNumbers(text: string): { raw: string; value: number; scale: number; alt?: number }[] {
  const out: { raw: string; value: number; scale: number; alt?: number }[] = [];
  const re = /(-|−)?\d{1,3}(?:[   ]\d{3})+(?:,\d+)?|(-|−)?\d{1,3}(?:,\d{3})+(?:\.\d+)?|(-|−)?\d+(?:[.,]\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const raw = m[0];
    let s = raw.replace(/[   ]/g, "").replace("−", "-");
    let alt: number | undefined;
    if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s) || /^-?\d{1,3}(,\d{3}){2,}$/.test(s)) s = s.replace(/,/g, "");
    else if (/^-?\d{1,3},\d{3}$/.test(s)) {
      alt = Number(s.replace(",", "")); // ambiguous: FR decimal "1,234" or EN thousands "1,234"
      s = s.replace(",", ".");
    } else if (/,\d+$/.test(s)) s = s.replace(",", ".");
    const v = Number(s);
    if (!Number.isFinite(v)) continue;
    const after = text.slice(m.index + raw.length, m.index + raw.length + 14).toLowerCase();
    const scale = /^\s*(md|mds|milliards?|bn|b\b)/.test(after) ? 1e9 : /^\s*(t\b|trillions?|billions? de milliards)/.test(after) ? 1e12 : /^\s*(m\b|m€|m\$|millions?)/.test(after) ? 1e6 : /^\s*(k\b|milliers)/.test(after) ? 1e3 : 1;
    out.push({ raw: raw + (scale !== 1 ? after.match(/^\s*\S+/)?.[0] ?? "" : ""), value: v, scale, alt });
  }
  return out;
}

/**
 * Every number in the generated prose must match (within rounding) a number
 * present in the evidence: raw values, their ×100 percentage form, or their
 * scaled forms (thousands → trillions). Years and small counts are ignored.
 */
export function verifyNumbers(blocks: AnswerBlock[], known: number[]) {
  const cands = new Set<number>();
  for (const k of known) {
    if (!Number.isFinite(k)) continue;
    for (const f of [1, 100, 1e-3, 1e-6, 1e-9, 1e-12]) cands.add(Math.abs(k * f));
  }
  const arr = [...cands];
  const matches = (x: number) => {
    const a = Math.abs(x);
    return arr.some((c) => {
      const tol = Math.max(0.006 * c, decimalsTol(a));
      return Math.abs(c - a) <= tol;
    });
  };
  let checked = 0;
  const unverified: string[] = [];
  for (const b of blocks) {
    const texts = b.type === "text" ? [b.text] : b.type === "table" ? b.rows.flat().map(String) : [];
    for (const t of texts) {
      for (const n of extractNumbers(t.replace(/\[S\d+\]/g, ""))) {
        const v = n.value;
        if (Number.isInteger(v) && v >= 1900 && v <= 2100 && n.scale === 1) continue; // years
        if (Math.abs(v) <= 12 && Number.isInteger(v) && n.scale === 1) continue; // counts, quarters, n° de page
        checked++;
        if (!matches(v * n.scale) && !matches(v) && !(n.alt != null && (matches(n.alt) || matches(n.alt * n.scale)))) unverified.push(n.raw.trim());
      }
    }
  }
  return { checkedNumbers: checked, unverified: [...new Set(unverified)], method: "Chaque nombre du texte est rapproché (tolérance d'arrondi) des valeurs des sources et des calculs exécutés." };
}

function decimalsTol(a: number) {
  // a value written "3,2" may come from 3.15–3.25
  const s = a.toString();
  const dec = s.includes(".") ? s.split(".")[1].length : 0;
  return 0.5 * 10 ** -dec;
}
