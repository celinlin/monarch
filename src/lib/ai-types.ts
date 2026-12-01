// Shared (client + server) shapes for the research assistant.
export type AssistantMode = "auto" | "explain" | "compare" | "investigate" | "model" | "challenge";

export type Role = "fact" | "calculation" | "assumption" | "interpretation" | "uncertainty";

export type SourceRef = {
  id: number;
  kind: "sec" | "document" | "calc" | "market" | "macro" | "glossary";
  label: string;
  href?: string;
  excerpt?: string;
  page?: number;
  documentId?: number;
  asOf?: string | null;
  formula?: string;
};

export type AnswerBlock =
  | { type: "text"; role: Role; text: string; cites: number[] }
  | { type: "table"; title: string; columns: string[]; rows: (string | number | null)[][]; cites: number[]; note?: string }
  | { type: "chart"; title: string; kind: "bar" | "line"; unit: "currency" | "pct" | "x" | "per_share" | "number"; currency?: string | null; labels: string[]; series: { name: string; values: (number | null)[] }[]; cites: number[] };

export type Answer = {
  mode: "llm" | "retrieval";
  intent: AssistantMode;
  question: string;
  title: string;
  period?: string;
  blocks: AnswerBlock[];
  sources: SourceRef[];
  followUps: string[];
  warnings: string[];
  verification: { checkedNumbers: number; unverified: string[]; method: string };
  entities: { tickers: string[]; documentIds: number[] };
  answerId?: number;
};
