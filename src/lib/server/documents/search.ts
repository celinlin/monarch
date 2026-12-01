import "server-only";
import { db } from "@/lib/server/db";
import type { LibraryHit, SearchHit, SearchOptions } from "./types";
import { escapeHtml, stripDiacritics } from "./text";

/**
 * Full-text retrieval over document chunks (SQLite FTS5, BM25 ranking).
 *
 * Security:
 *  - raw user input is NEVER passed to MATCH: `buildFtsQuery` tokenizes it and
 *    emits only quoted terms joined with OR;
 *  - every query is scoped by user_id (on both chunks and documents);
 *  - snippets are HTML-escaped; only our own <mark> tags are added.
 *
 * Semantic (embedding) search is a planned extension: implement `SearchBackend`
 * and register it with `setSearchBackend` (e.g. hybrid BM25 + vectors).
 */

export interface SearchBackend {
  readonly id: string;
  search(userId: number, query: string, opts?: SearchOptions): Promise<SearchHit[]>;
}

// prettier-ignore
const STOPWORDS = new Set([
  // FR
  "le","la","les","un","une","des","du","de","d","l","et","ou","en","au","aux","a","ce","ces","cet","cette","qui","que","quoi","dont","ou",
  "dans","par","pour","sur","sous","avec","sans","est","sont","etre","ete","il","elle","ils","elles","on","nous","vous","je","tu","se","sa","son","ses",
  "leur","leurs","ne","pas","plus","moins","tres","quel","quelle","quels","quelles","comment","combien","pourquoi","y","t","s","n","m","c","qu",
  // EN
  "the","a","an","and","or","of","to","in","on","at","by","for","with","without","is","are","was","were","be","been","it","its","this","that","these",
  "those","what","which","who","how","why","when","where","do","does","did","from","as","not","no","but","if","than","then","so","our","their","his","her",
]);

const MAX_TERMS = 24;

/** Turn free text into a safe FTS5 expression ("term" OR "term"* …), or null if nothing searchable remains. */
export function buildFtsQuery(input: string): string | null {
  const tokens = input.toLowerCase().slice(0, 500).match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const t of tokens) {
    const base = stripDiacritics(t);
    if (STOPWORDS.has(base)) continue;
    if (t.length < 2 && !/\d/.test(t)) continue;
    if (seen.has(base)) continue;
    seen.add(base);
    // tokens only contain letters/digits, so they cannot break out of the quotes
    terms.push(t.length >= 5 ? `"${t}"*` : `"${t}"`);
    if (terms.length >= MAX_TERMS) break;
  }
  return terms.length ? terms.join(" OR ") : null;
}

const MARK_OPEN = "\uE000";
const MARK_CLOSE = "\uE001";

function safeSnippet(raw: string): string {
  return escapeHtml(raw.replace(/[\uE002-\uE0FF]/g, ""))
    .replace(new RegExp(MARK_OPEN, "g"), "<mark>")
    .replace(new RegExp(MARK_CLOSE, "g"), "</mark>");
}

interface RawHit {
  id: number;
  document_id: number;
  filename: string;
  page: number;
  text: string;
  snip: string;
  rank: number;
}

/** BM25 search over the user's chunks. Synchronous (better-sqlite3). */
export function searchChunks(userId: number, query: string, opts: SearchOptions = {}): SearchHit[] {
  const match = buildFtsQuery(query);
  if (!match) return [];
  const limit = Math.max(1, Math.min(opts.limit ?? 20, 500));
  const params: (string | number)[] = [MARK_OPEN, MARK_CLOSE, match, userId, userId];
  let docFilter = "";
  if (opts.documentIds) {
    const ids = opts.documentIds.filter((x) => Number.isInteger(x));
    if (!ids.length) return [];
    docFilter = ` AND c.document_id IN (${ids.map(() => "?").join(",")})`;
    params.push(...ids);
  }
  params.push(limit);
  const rows = db()
    .prepare(
      `SELECT c.id, c.document_id, d.filename, c.page, c.text,
              snippet(chunks_fts, 0, ?, ?, '…', 24) AS snip,
              bm25(chunks_fts) AS rank
         FROM chunks_fts
         JOIN document_chunks c ON c.id = chunks_fts.rowid
         JOIN documents d ON d.id = c.document_id
        WHERE chunks_fts MATCH ? AND c.user_id = ? AND d.user_id = ?${docFilter}
        ORDER BY rank
        LIMIT ?`,
    )
    .all(...params) as RawHit[];
  return rows.map((r) => ({
    chunkId: r.id,
    documentId: r.document_id,
    filename: r.filename,
    page: r.page,
    text: r.text,
    snippet: safeSnippet(r.snip),
    score: Math.round(-r.rank * 1000) / 1000,
  }));
}

/** Document-level search: chunk hits grouped by document (best documents first). */
export function searchLibrary(userId: number, q: string, opts: { limit?: number } = {}): LibraryHit[] {
  const hits = searchChunks(userId, q, { limit: 500 });
  if (!hits.length) return [];
  const byDoc = new Map<number, SearchHit[]>();
  for (const h of hits) {
    const arr = byDoc.get(h.documentId) ?? [];
    arr.push(h);
    byDoc.set(h.documentId, arr);
  }
  const ids = [...byDoc.keys()];
  const meta = db()
    .prepare(
      `SELECT id, doc_type, issuer, fiscal_year FROM documents WHERE user_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
    )
    .all(userId, ...ids) as { id: number; doc_type: string | null; issuer: string | null; fiscal_year: number | null }[];
  const metaById = new Map(meta.map((m) => [m.id, m]));
  const out: LibraryHit[] = [];
  for (const [documentId, arr] of byDoc) {
    const m = metaById.get(documentId);
    if (!m) continue;
    arr.sort((a, b) => b.score - a.score);
    // score: best chunk + diminishing credit for additional matching chunks
    const score = arr.slice(0, 5).reduce((s, h, i) => s + h.score / (i + 1), 0);
    out.push({
      documentId,
      filename: arr[0].filename,
      docType: (m.doc_type as LibraryHit["docType"]) ?? null,
      issuer: m.issuer,
      fiscalYear: m.fiscal_year,
      matches: arr.length,
      score: Math.round(score * 1000) / 1000,
      passages: arr.slice(0, 3).map((h) => ({ page: h.page, snippet: h.snippet, chunkId: h.chunkId })),
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, opts.limit ?? 20);
}

/** Default backend: lexical BM25 via FTS5. */
export const bm25Backend: SearchBackend = {
  id: "bm25",
  async search(userId, query, opts) {
    return searchChunks(userId, query, opts);
  },
};

let activeBackend: SearchBackend = bm25Backend;

/** Plug another retrieval backend (e.g. embeddings / hybrid). */
export function setSearchBackend(b: SearchBackend) {
  activeBackend = b;
}

export function getSearchBackend(): SearchBackend {
  return activeBackend;
}
