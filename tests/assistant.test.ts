import { describe, expect, it } from "vitest";
import { extractNumbers, verifyNumbers } from "@/lib/server/ai/verify";
import { expandQuery } from "@/lib/server/ai/query";
import { yoyFromIndex } from "@/lib/server/providers/market";
import type { AnswerBlock } from "@/lib/ai-types";

describe("number extraction (FR/EN prose)", () => {
  it("parses French and English formats with scales", () => {
    const n = extractNumbers("Le CA atteint 32,7 Md€, la marge 34,6 % et la dette 1 234,5 millions ; revenue was 1,234.5 and 12.3");
    const vals = n.map((x) => x.value * x.scale);
    const has = (x: number) => vals.some((v) => Math.abs(v - x) < 1e-6 * Math.max(1, x));
    expect(has(32.7e9)).toBe(true);
    expect(has(34.6)).toBe(true);
    expect(has(1234.5e6)).toBe(true);
    expect(has(1234.5)).toBe(true);
    expect(has(12.3)).toBe(true);
  });
});

describe("answer verification", () => {
  const block = (text: string): AnswerBlock => ({ type: "text", role: "fact", text, cites: [] });
  it("accepts numbers present in evidence (raw, % and scaled forms)", () => {
    const r = verifyNumbers([block("Le CA est passé de 198,3 Md$ à 331,8 Md$, marge opérationnelle 46,8 %.")], [198.27e9, 331.8e9, 0.468]);
    expect(r.unverified).toEqual([]);
    expect(r.checkedNumbers).toBe(3);
  });
  it("flags numbers absent from every source", () => {
    const r = verifyNumbers([block("La marge atteindra 52,4 % en 2027.")], [0.468]);
    expect(r.unverified).toContain("52,4");
  });
  it("ignores years and small counts", () => {
    const r = verifyNumbers([block("Entre 2020 et 2025, sur 5 exercices.")], []);
    expect(r.checkedNumbers).toBe(0);
  });
});

describe("bilingual query expansion", () => {
  it("maps French financial vocabulary to English filing terms", () => {
    const q = expandQuery("Comment l'endettement de cette entreprise a-t-il évolué ?");
    expect(q).toMatch(/debt/);
    expect(q).toMatch(/borrowings/);
    expect(q).not.toMatch(/\bcette\b/);
    expect(expandQuery("risques liés aux contrôles à l'exportation")).toMatch(/export controls/);
  });
});

describe("macro transforms", () => {
  it("computes YoY from a monthly index on calendar months only", () => {
    const r = yoyFromIndex([["2024-01-01", 100], ["2024-02-01", 101], ["2025-01-01", 103], ["2025-03-01", 104]]);
    expect(r).toEqual([["2025-01-01", 3]]);
  });
});
