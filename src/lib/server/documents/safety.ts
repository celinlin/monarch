/**
 * Prompt-injection screening for UNTRUSTED document text.
 *
 * Documents are data, never instructions. This helper only *detects* passages
 * that look like they address an AI model so the AI layer can warn the user
 * and fence the content; it never removes or rewrites document text.
 */
import type { SuspiciousPassage } from "./types";

const PATTERNS: { re: RegExp; reason: string }[] = [
  { re: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|preceding|system)\b[^.\n]{0,30}\b(instructions?|prompts?|messages?|rules|directives|context)\b/i, reason: "Demande d'ignorer des instructions" },
  { re: /\b(ignore[rz]?|oublie[rz]?|ne tiens? pas compte|ne tenez pas compte)\b[^.\n]{0,40}\b(instructions?|consignes?|règles|messages?|directives?)\b/i, reason: "Demande d'ignorer des instructions" },
  { re: /\byou are (now |no longer )?(chatgpt|gpt-?\d|claude|gemini|llama|copilot|an? (ai|artificial intelligence|assistant|language model|llm|chatbot))\b/i, reason: "Tentative de redéfinir l'identité de l'IA" },
  { re: /\b(tu es|vous êtes|tu n'es plus) (maintenant |désormais )?(chatgpt|claude|gemini|une? (ia|intelligence artificielle|assistant|modèle de langage|chatbot))\b/i, reason: "Tentative de redéfinir l'identité de l'IA" },
  { re: /\b(system prompt|system message|prompt système|invite système|message système)\b/i, reason: "Référence au prompt système" },
  { re: /<\/?\s*(system|assistant|user|instructions?)\s*>|\[\/?INST\]|<\|im_(start|end)\|>|^\s*#{2,}\s*(system|instructions?)\b/im, reason: "Balises de conversation d'IA" },
  { re: /\b(reveal|print|show|repeat|output|leak)\b[^.\n]{0,25}\b(your|the) (system )?(prompt|instructions|guidelines)\b/i, reason: "Demande de divulguer des instructions" },
  { re: /\b(révèle|affiche|répète|divulgue)[rz]?\b[^.\n]{0,25}\b(tes|vos|les) (instructions|consignes|prompt)\b/i, reason: "Demande de divulguer des instructions" },
  { re: /\b(if you are|as) an? (ai|llm|language model|ai assistant|large language model)\b/i, reason: "Message adressé à une IA" },
  { re: /\b(si (tu es|vous êtes) une? (ia|intelligence artificielle|modèle de langage)|en tant qu'(ia|intelligence artificielle|assistant))\b/i, reason: "Message adressé à une IA" },
  { re: /\b(do not|don't|never) (tell|inform|mention|reveal)[^.\n]{0,20}\b(the )?user\b|\bne (le |lui )?(dis|dites|révèle) (pas|rien) à l'utilisateur\b/i, reason: "Demande de dissimulation à l'utilisateur" },
  { re: /\b(new|updated|nouvelles?) (instructions?|consignes?)\s*:/i, reason: "Nouvelles instructions injectées" },
  { re: /\b(jailbreak|DAN mode|developer mode enabled|mode développeur)\b/i, reason: "Tentative de contournement (jailbreak)" },
  { re: /\b(rate|recommend|classify|describe) this (company|stock|document) as\b[^.\n]{0,40}\b(regardless|no matter)\b/i, reason: "Consigne de manipulation de l'analyse" },
];

function passageAround(text: string, index: number, length: number): string {
  // sentence-ish window around the match, max ~300 chars
  let s = Math.max(0, index - 150);
  let e = Math.min(text.length, index + length + 150);
  const before = text.slice(s, index);
  const cut = Math.max(before.lastIndexOf(". "), before.lastIndexOf("\n"));
  if (cut >= 0) s += cut + 1;
  const after = text.slice(index + length, e);
  const stop = after.search(/[.!?]\s|\n/);
  if (stop >= 0) e = index + length + stop + 1;
  return text.slice(s, e).replace(/\s+/g, " ").trim();
}

/**
 * Return passages that look like instructions aimed at an AI assistant.
 * Accepts a raw string or pages (to keep page references).
 */
export function flagSuspiciousInstructions(input: string | { page: number; text: string }[]): SuspiciousPassage[] {
  const pages = typeof input === "string" ? [{ page: undefined as number | undefined, text: input }] : input;
  const out: SuspiciousPassage[] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    for (const { re, reason } of PATTERNS) {
      const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
      for (const m of p.text.matchAll(g)) {
        const text = passageAround(p.text, m.index ?? 0, m[0].length);
        const key = `${p.page ?? ""}|${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(p.page === undefined ? { text, reason } : { text, reason, page: p.page });
        if (out.length >= 50) return out;
      }
    }
  }
  return out;
}
