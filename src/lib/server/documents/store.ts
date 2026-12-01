import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import { db, dataDir, nowIso } from "@/lib/server/db";
import { analyzeDocument, diffDocuments } from "./analyze";
import { chunkPages } from "./chunk";
import { DocumentParseError, extensionOf, parseDocument, validateUpload } from "./parse";
import { flagSuspiciousInstructions } from "./safety";
import { buildFtsQuery } from "./search";
import type {
  DocDiff,
  DocumentFilters,
  DocumentListItem,
  DocumentPage,
  DocumentRow,
  DocumentStage,
  DocumentStatus,
  IssuerCandidate,
  ParsedTable,
  SuspiciousPassage,
} from "./types";

/**
 * Persistence & processing pipeline for user documents.
 * All read/write entry points that take a `userId` filter by it.
 */

// ---------------------------------------------------------------------------
// Row mapping
// ---------------------------------------------------------------------------

interface DbDocument {
  id: number;
  user_id: number;
  filename: string;
  mime: string;
  ext: string;
  size: number;
  sha256: string;
  storage_path: string;
  source_url: string | null;
  status: string;
  stage: string | null;
  error: string | null;
  doc_type: string | null;
  doc_type_confidence: number | null;
  issuer: string | null;
  company_id: number | null;
  fiscal_year: number | null;
  period_label: string | null;
  period_end: string | null;
  currency: string | null;
  units: string | null;
  language: string | null;
  page_count: number | null;
  text_chars: number | null;
  folder: string;
  tags: string;
  summary: string | null;
  metrics: string | null;
  risks: string | null;
  warnings: string;
  duplicate_of: number | null;
  previous_version_id: number | null;
  created_at: string;
  processed_at: string | null;
}

function json<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

function toListItem(r: DbDocument): DocumentListItem {
  return {
    id: r.id,
    userId: r.user_id,
    filename: r.filename,
    mime: r.mime,
    ext: r.ext,
    size: r.size,
    sha256: r.sha256,
    sourceUrl: r.source_url,
    status: r.status as DocumentStatus,
    stage: (r.stage as DocumentStage | null) ?? null,
    error: r.error,
    docType: r.doc_type as DocumentRow["docType"],
    docTypeConfidence: r.doc_type_confidence,
    issuer: r.issuer,
    companyId: r.company_id,
    fiscalYear: r.fiscal_year,
    periodLabel: r.period_label,
    periodEnd: r.period_end,
    currency: r.currency,
    units: r.units,
    language: (r.language as DocumentRow["language"]) ?? null,
    pageCount: r.page_count,
    textChars: r.text_chars,
    folder: r.folder,
    tags: json<string[]>(r.tags, []),
    warnings: json<string[]>(r.warnings, []),
    duplicateOf: r.duplicate_of,
    previousVersionId: r.previous_version_id,
    createdAt: r.created_at,
    processedAt: r.processed_at,
  };
}

function toRow(r: DbDocument): DocumentRow {
  return {
    ...toListItem(r),
    summary: json(r.summary, null),
    metrics: json(r.metrics, []),
    risks: json(r.risks, []),
  };
}

const LIST_COLUMNS = `id, user_id, filename, mime, ext, size, sha256, storage_path, source_url, status, stage, error, doc_type,
  doc_type_confidence, issuer, company_id, fiscal_year, period_label, period_end, currency, units, language, page_count,
  text_chars, folder, tags, NULL AS summary, NULL AS metrics, NULL AS risks, warnings, duplicate_of, previous_version_id,
  created_at, processed_at`;

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface CreateDocumentInput {
  filename: string;
  mime: string;
  buffer: Buffer;
  sourceUrl?: string;
  folder?: string;
}

/**
 * Store an uploaded file and queue it for processing.
 * Validates size + magic bytes first (throws DocumentParseError with a French message).
 * Same user + same SHA-256 → returns the existing document (`duplicateOf`), nothing is reprocessed.
 */
export function createDocument(userId: number, input: CreateDocumentInput): { id: number; duplicateOf?: number } {
  const kind = validateUpload(input.buffer, input.filename, input.mime);
  const sha = crypto.createHash("sha256").update(input.buffer).digest("hex");
  const d = db();
  const existing = d.prepare("SELECT id FROM documents WHERE user_id = ? AND sha256 = ? ORDER BY id LIMIT 1").get(userId, sha) as
    | { id: number }
    | undefined;
  if (existing) return { id: existing.id, duplicateOf: existing.id };

  const ext = extensionOf(input.filename) || kind;
  const storagePath = dataDir("documents", String(userId), `${sha}.${ext}`);
  if (!fs.existsSync(storagePath)) fs.writeFileSync(storagePath, input.buffer);
  const filename = sanitizeFilename(input.filename);
  const info = d
    .prepare(
      `INSERT INTO documents (user_id, filename, mime, ext, size, sha256, storage_path, source_url, status, stage, folder, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', NULL, ?, ?)`,
    )
    .run(userId, filename, input.mime || "application/octet-stream", ext, input.buffer.length, sha, storagePath, input.sourceUrl ?? null, input.folder?.trim() || "Bibliothèque", nowIso());
  return { id: Number(info.lastInsertRowid) };
}

function sanitizeFilename(name: string): string {
  // keep the user's name for display; drop path components and control chars
  const base = name.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return base.slice(0, 255) || "document";
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------

let companyCache: { at: number; list: IssuerCandidate[] } | null = null;

/** Known issuers: tracked companies + SEC ticker directory (cached 10 min). */
function issuerCandidates(): IssuerCandidate[] {
  if (companyCache && Date.now() - companyCache.at < 10 * 60_000) return companyCache.list;
  const d = db();
  const companies = d.prepare("SELECT id, cik, ticker, name FROM companies").all() as { id: number; cik: string; ticker: string; name: string }[];
  const byCik = new Map(companies.map((c) => [c.cik, c.id]));
  const dir = d.prepare("SELECT ticker, cik, name FROM ticker_directory").all() as { ticker: string; cik: string; name: string }[];
  const list: IssuerCandidate[] = [
    ...companies.map((c) => ({ name: c.name, ticker: c.ticker, cik: c.cik, companyId: c.id })),
    ...dir.map((t) => ({ name: t.name, ticker: t.ticker, cik: t.cik, companyId: byCik.get(t.cik) })),
  ];
  companyCache = { at: Date.now(), list };
  return list;
}

/** Remove FTS entries, chunks, pages and tables of a document (FTS external content needs explicit deletes). */
function clearDerived(documentId: number) {
  const d = db();
  const chunks = d.prepare("SELECT id, text FROM document_chunks WHERE document_id = ?").all(documentId) as { id: number; text: string }[];
  const del = d.prepare("INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', ?, ?)");
  for (const c of chunks) del.run(c.id, c.text);
  d.prepare("DELETE FROM document_chunks WHERE document_id = ?").run(documentId);
  d.prepare("DELETE FROM document_pages WHERE document_id = ?").run(documentId);
  d.prepare("DELETE FROM document_tables WHERE document_id = ?").run(documentId);
}

function setStage(id: number, stage: DocumentStage) {
  db().prepare("UPDATE documents SET status = 'processing', stage = ?, error = NULL WHERE id = ?").run(stage, id);
}

// Private-use chars are reserved for our internal markers (snippets): strip them from document text.
const cleanText = (s: string) => s.replace(/[\uE000-\uF8FF]/g, "");

/**
 * Parse → classify → extract → index one document. Idempotent: previous
 * pages/tables/chunks/FTS rows are replaced. Never throws for document errors
 * (the row gets status 'error' with a French message).
 */
export async function processDocument(id: number): Promise<DocumentStatus> {
  const d = db();
  const row = d.prepare("SELECT * FROM documents WHERE id = ?").get(id) as DbDocument | undefined;
  if (!row) throw new Error(`Document ${id} introuvable`);
  try {
    setStage(id, "parsing");
    if (!fs.existsSync(row.storage_path)) throw new DocumentParseError("Fichier source introuvable sur le disque.", "corrupt");
    const buffer = fs.readFileSync(row.storage_path);
    const parsed = await parseDocument({ buffer, filename: row.filename, mime: row.mime });
    const pages = parsed.pages.map((p) => ({ ...p, text: cleanText(p.text) }));
    const tables: ParsedTable[] = parsed.tables.map((t) => ({ ...t, rows: t.rows.map((r) => r.map(cleanText)) }));

    setStage(id, "classifying");
    const ext = row.ext.toLowerCase();
    const analysis = analyzeDocument({
      pages,
      tables,
      filename: row.filename,
      companies: issuerCandidates(),
      tableHint: ext === "xlsx" || ext === "xlsm" ? "en" : undefined,
    });

    // A company assigned explicitly (SEC filing import, user choice) wins over text-based detection.
    const preset = row.company_id ? (d.prepare("SELECT name FROM companies WHERE id = ?").get(row.company_id) as { name: string } | undefined) : undefined;
    if (preset) {
      const detected = analysis.issuer?.issuer;
      analysis.issuer = { ...(analysis.issuer ?? {}), issuer: preset.name, companyId: row.company_id ?? undefined, confidence: 1 };
      if (analysis.summary.detection) analysis.summary.detection.issuer = analysis.issuer;
      if (detected && detected !== preset.name) analysis.summary.overview = analysis.summary.overview.split(detected).join(preset.name);
    }
    setStage(id, "extracting");
    const warnings = [...parsed.warnings];
    const suspicious = flagSuspiciousInstructions(pages);
    if (suspicious.length) {
      const pagesList = [...new Set(suspicious.map((s) => s.page))].slice(0, 15).join(", ");
      warnings.push(
        `Passage(s) ressemblant à des instructions adressées à une IA (p. ${pagesList}) : contenu traité comme simple donnée, jamais exécuté.`,
      );
    }
    if (analysis.units.conflicting) warnings.push("Plusieurs échelles ou devises sont déclarées dans le document : vérifier les unités des chiffres extraits.");
    const uncertain = analysis.keyFigures.filter((k) => k.uncertain).length;
    if (uncertain) warnings.push(`${uncertain} chiffre(s) clé(s) marqué(s) incertain(s) : vérifier la source citée.`);
    if (analysis.issuer && analysis.issuer.confidence < 0.5) warnings.push(`Émetteur identifié avec une confiance faible (${analysis.issuer.issuer}).`);

    setStage(id, "indexing");
    const chunks = chunkPages(pages);
    const status: DocumentStatus = parsed.needsOcr ? "needs_ocr" : "ready";
    const companyId = preset ? row.company_id : analysis.issuer?.companyId ?? null;
    const fiscalYear = analysis.period.fiscalYear ?? null;
    const docType = analysis.classification.docType;

    d.transaction(() => {
      clearDerived(id);
      const insPage = d.prepare("INSERT INTO document_pages (document_id, page, label, text) VALUES (?, ?, ?, ?)");
      for (const p of pages) insPage.run(id, p.page, p.label, p.text);
      const insTable = d.prepare("INSERT INTO document_tables (document_id, page, name, rows) VALUES (?, ?, ?, ?)");
      for (const t of tables) insTable.run(id, t.page, t.name ?? null, JSON.stringify(t.rows));
      const insChunk = d.prepare(
        "INSERT INTO document_chunks (document_id, user_id, page, ord, char_start, char_end, text) VALUES (?, ?, ?, ?, ?, ?, ?)",
      );
      const insFts = d.prepare("INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)");
      for (const c of chunks) {
        const info = insChunk.run(id, row.user_id, c.page, c.ord, c.start, c.end, c.text);
        insFts.run(Number(info.lastInsertRowid), c.text);
      }
      // previous version: same user, company and type, earlier fiscal year
      let previous: number | null = null;
      if (companyId !== null && fiscalYear !== null && docType !== "other") {
        const prev = d
          .prepare(
            `SELECT id FROM documents WHERE user_id = ? AND company_id = ? AND doc_type = ? AND fiscal_year < ? AND id != ?
              ORDER BY fiscal_year DESC, id DESC LIMIT 1`,
          )
          .get(row.user_id, companyId, docType, fiscalYear, id) as { id: number } | undefined;
        previous = prev?.id ?? null;
      }
      d.prepare(
        `UPDATE documents SET status = ?, stage = NULL, error = NULL, doc_type = ?, doc_type_confidence = ?, issuer = ?, company_id = ?,
           fiscal_year = ?, period_label = ?, period_end = ?, currency = ?, units = ?, language = ?, page_count = ?, text_chars = ?,
           tags = ?, summary = ?, metrics = ?, risks = ?, warnings = ?, previous_version_id = ?, processed_at = ?
         WHERE id = ?`,
      ).run(
        status,
        docType,
        analysis.classification.confidence,
        analysis.issuer?.issuer ?? null,
        companyId,
        fiscalYear,
        analysis.period.periodLabel ?? null,
        analysis.period.periodEnd ?? null,
        analysis.units.currency ?? null,
        analysis.units.units ?? null,
        analysis.language,
        pages.length,
        pages.reduce((s, p) => s + p.text.length, 0),
        JSON.stringify(analysis.tags),
        JSON.stringify(analysis.summary),
        JSON.stringify(analysis.keyFigures),
        JSON.stringify(analysis.risks),
        JSON.stringify(warnings),
        previous,
        nowIso(),
        id,
      );
    })();
    return status;
  } catch (e) {
    const message =
      e instanceof DocumentParseError ? e.message : `Erreur de traitement : ${String((e as Error)?.message ?? e).slice(0, 300)}`;
    d.prepare("UPDATE documents SET status = 'error', error = ?, processed_at = ? WHERE id = ?").run(message, nowIso(), id);
    return "error";
  }
}

let queueRun: Promise<number> | null = null;

/**
 * Process up to `limit` queued documents sequentially (simple in-process worker).
 * Returns the number of documents processed. Concurrent calls share the same run.
 */
export function processQueue(limit = 5): Promise<number> {
  if (queueRun) return queueRun;
  queueRun = (async () => {
    let n = 0;
    try {
      const d = db();
      const ids = d.prepare("SELECT id FROM documents WHERE status = 'queued' ORDER BY id LIMIT ?").all(limit) as { id: number }[];
      for (const { id } of ids) {
        // atomic claim (another process may share the database)
        const claimed = d.prepare("UPDATE documents SET status = 'processing', stage = 'parsing' WHERE id = ? AND status = 'queued'").run(id);
        if (!claimed.changes) continue;
        await processDocument(id);
        n++;
      }
    } finally {
      queueRun = null;
    }
    return n;
  })();
  return queueRun;
}

/** Put a document back in the queue (e.g. after a pipeline upgrade). */
export function requeueDocument(userId: number, id: number): boolean {
  const r = db().prepare("UPDATE documents SET status = 'queued', stage = NULL, error = NULL WHERE id = ? AND user_id = ?").run(id, userId);
  return r.changes > 0;
}

// ---------------------------------------------------------------------------
// Delete / update
// ---------------------------------------------------------------------------

export function deleteDocument(userId: number, id: number): boolean {
  const d = db();
  const row = d.prepare("SELECT id, storage_path FROM documents WHERE id = ? AND user_id = ?").get(id, userId) as
    | { id: number; storage_path: string }
    | undefined;
  if (!row) return false;
  d.transaction(() => {
    clearDerived(id);
    d.prepare("DELETE FROM documents WHERE id = ? AND user_id = ?").run(id, userId);
  })();
  const stillUsed = d.prepare("SELECT 1 FROM documents WHERE storage_path = ? LIMIT 1").get(row.storage_path);
  if (!stillUsed) {
    try {
      fs.unlinkSync(row.storage_path);
    } catch {
      /* already gone */
    }
  }
  return true;
}

/** Update user-editable fields (folder, tags). */
export function updateDocumentMeta(userId: number, id: number, patch: { folder?: string; tags?: string[] }): boolean {
  const sets: string[] = [];
  const params: (string | number)[] = [];
  if (patch.folder !== undefined) {
    sets.push("folder = ?");
    params.push(patch.folder.trim().slice(0, 120) || "Bibliothèque");
  }
  if (patch.tags !== undefined) {
    sets.push("tags = ?");
    params.push(JSON.stringify([...new Set(patch.tags.map((t) => t.trim().slice(0, 60)).filter(Boolean))].slice(0, 50)));
  }
  if (!sets.length) return false;
  const r = db()
    .prepare(`UPDATE documents SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`)
    .run(...params, id, userId);
  return r.changes > 0;
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);

export function listDocuments(userId: number, filters: DocumentFilters = {}): DocumentListItem[] {
  const where: string[] = ["user_id = ?"];
  const params: (string | number)[] = [userId];
  if (filters.companyId !== undefined) {
    where.push("company_id = ?");
    params.push(filters.companyId);
  }
  if (filters.docType) {
    where.push("doc_type = ?");
    params.push(filters.docType);
  }
  if (filters.year !== undefined) {
    where.push("fiscal_year = ?");
    params.push(filters.year);
  }
  if (filters.folder) {
    where.push("folder = ?");
    params.push(filters.folder);
  }
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  const q = filters.q?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    const ors = ["filename LIKE ? ESCAPE '\\'", "issuer LIKE ? ESCAPE '\\'", "tags LIKE ? ESCAPE '\\'"];
    params.push(like, like, like);
    const match = buildFtsQuery(q);
    if (match) {
      ors.push(
        `id IN (SELECT c.document_id FROM chunks_fts JOIN document_chunks c ON c.id = chunks_fts.rowid
                 WHERE chunks_fts MATCH ? AND c.user_id = ?)`,
      );
      params.push(match, userId);
    }
    where.push(`(${ors.join(" OR ")})`);
  }
  const limit = Math.max(1, Math.min(filters.limit ?? 200, 1000));
  const offset = Math.max(0, filters.offset ?? 0);
  const rows = db()
    .prepare(`SELECT ${LIST_COLUMNS} FROM documents WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as DbDocument[];
  return rows.map(toListItem);
}

export function getDocument(userId: number, id: number): DocumentRow | null {
  const r = db().prepare("SELECT * FROM documents WHERE id = ? AND user_id = ?").get(id, userId) as DbDocument | undefined;
  return r ? toRow(r) : null;
}

export function getPage(userId: number, id: number, page: number): DocumentPage | null {
  const d = db();
  const doc = d.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ?").get(id, userId);
  if (!doc) return null;
  const p = d.prepare("SELECT page, label, text FROM document_pages WHERE document_id = ? AND page = ?").get(id, page) as
    | { page: number; label: string | null; text: string }
    | undefined;
  if (!p) return null;
  const count = (d.prepare("SELECT COUNT(*) AS n FROM document_pages WHERE document_id = ?").get(id) as { n: number }).n;
  const tables = (d.prepare("SELECT page, name, rows FROM document_tables WHERE document_id = ? AND page = ? ORDER BY id").all(id, page) as {
    page: number;
    name: string | null;
    rows: string;
  }[]).map((t) => ({ page: t.page, name: t.name ?? undefined, rows: json<string[][]>(t.rows, []) }));
  return { documentId: id, page: p.page, label: p.label ?? `Page ${p.page}`, text: p.text, pageCount: count, tables };
}

/** File on disk for downloads (path is server-side only). */
export function getDocumentFile(userId: number, id: number): { path: string; filename: string; mime: string } | null {
  const r = db().prepare("SELECT storage_path, filename, mime FROM documents WHERE id = ? AND user_id = ?").get(id, userId) as
    | { storage_path: string; filename: string; mime: string }
    | undefined;
  return r && fs.existsSync(r.storage_path) ? { path: r.storage_path, filename: r.filename, mime: r.mime } : null;
}

function loadPages(id: number): { page: number; label: string; text: string }[] {
  return db().prepare("SELECT page, COALESCE(label, 'Page ' || page) AS label, text FROM document_pages WHERE document_id = ? ORDER BY page").all(id) as {
    page: number;
    label: string;
    text: string;
  }[];
}

/** Passages that look like prompt-injection attempts (for the AI layer to warn / fence). */
export function getSuspiciousPassages(userId: number, id: number): SuspiciousPassage[] {
  if (!db().prepare("SELECT 1 FROM documents WHERE id = ? AND user_id = ?").get(id, userId)) return [];
  return flagSuspiciousInstructions(loadPages(id));
}

/** Compare two of the user's documents (A = older, B = newer). Null if either is missing. */
export function diffStoredDocuments(userId: number, idA: number, idB: number): DocDiff | null {
  const a = getDocument(userId, idA);
  const b = getDocument(userId, idB);
  if (!a || !b) return null;
  return diffDocuments(
    { documentId: a.id, label: a.filename, pages: loadPages(a.id), keyFigures: a.metrics },
    { documentId: b.id, label: b.filename, pages: loadPages(b.id), keyFigures: b.metrics },
  );
}
