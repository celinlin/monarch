import "server-only";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import JSZip from "jszip";
import Papa from "papaparse";
import type { FileKind, ParsedDoc, ParsedPage, ParsedTable } from "./types";
import { tidyText } from "./text";

/**
 * Document parsing: bytes → pages of text + tables + metadata.
 *
 * Document content is UNTRUSTED: nothing here executes or interprets it
 * (scripts are stripped from HTML, macros are never run, formulas are read as
 * cached values only).
 */

export const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;
/** Approximate size of a pseudo-page for formats without real pagination. */
const SECTION_CHARS = 3000;
const MAX_SHEET_ROWS = 5000;
const MAX_SHEET_COLS = 100;
const MAX_CSV_ROWS = 20000;
const MAX_HTML_TABLES = 400;

export class DocumentParseError extends Error {
  constructor(
    message: string,
    public code: "too_large" | "empty" | "unsupported" | "legacy_format" | "mismatch" | "corrupt",
  ) {
    super(message);
    this.name = "DocumentParseError";
  }
}

// ---------------------------------------------------------------------------
// Format detection & validation
// ---------------------------------------------------------------------------

const EXT_KIND: Record<string, FileKind> = {
  pdf: "pdf",
  xlsx: "xlsx",
  xlsm: "xlsx",
  csv: "csv",
  tsv: "tsv",
  docx: "docx",
  pptx: "pptx",
  html: "html",
  htm: "html",
  xhtml: "xhtml",
  txt: "txt",
  md: "md",
  markdown: "md",
};

const MIME_KIND: Record<string, FileKind> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/csv": "csv",
  "text/tab-separated-values": "tsv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/html": "html",
  "application/xhtml+xml": "xhtml",
  "text/plain": "txt",
  "text/markdown": "md",
};

const LEGACY_EXT: Record<string, string> = {
  xls: "Format Excel 97-2003 (.xls) non pris en charge : enregistrez le fichier au format .xlsx ou .csv puis réimportez-le.",
  doc: "Format Word 97-2003 (.doc) non pris en charge : enregistrez le fichier au format .docx ou PDF puis réimportez-le.",
  ppt: "Format PowerPoint 97-2003 (.ppt) non pris en charge : enregistrez le fichier au format .pptx ou PDF puis réimportez-le.",
};

export function extensionOf(filename: string): string {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(filename.trim());
  return m ? m[1].toLowerCase() : "";
}

const startsWith = (buf: Buffer, sig: number[], offset = 0) => sig.every((b, i) => buf[offset + i] === b);
const isZip = (buf: Buffer) => startsWith(buf, [0x50, 0x4b, 0x03, 0x04]);
const isOle = (buf: Buffer) => startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
/** %PDF must appear in the first 1 KB (the spec tolerates a small prefix). */
const isPdf = (buf: Buffer) => buf.subarray(0, 1024).includes("%PDF");
const looksBinary = (buf: Buffer) => buf.subarray(0, 8192).includes(0);

const ZIP_MARKERS: Partial<Record<FileKind, string>> = {
  xlsx: "xl/workbook.xml",
  docx: "word/document.xml",
  pptx: "ppt/presentation.xml",
};

/**
 * Resolve the file kind from extension (or MIME when there is no extension)
 * and verify the magic bytes. Throws DocumentParseError (French message).
 */
export function detectKind(buffer: Buffer, filename: string, mime?: string): FileKind {
  if (buffer.length > MAX_UPLOAD_BYTES)
    throw new DocumentParseError(`Fichier trop volumineux (${(buffer.length / 1048576).toFixed(1)} Mo) : la limite est de 60 Mo.`, "too_large");
  if (buffer.length === 0) throw new DocumentParseError("Fichier vide.", "empty");
  const ext = extensionOf(filename);
  if (LEGACY_EXT[ext]) throw new DocumentParseError(LEGACY_EXT[ext], "legacy_format");
  const kind = EXT_KIND[ext] ?? (mime ? MIME_KIND[mime.split(";")[0].trim().toLowerCase()] : undefined);
  if (!kind) throw new DocumentParseError(`Format de fichier non pris en charge${ext ? ` (.${ext})` : ""}.`, "unsupported");

  const mismatch = () =>
    new DocumentParseError(
      `Le contenu du fichier ne correspond pas à son extension${ext ? ` (.${ext})` : ""} : fichier refusé.`,
      "mismatch",
    );
  if (isOle(buffer)) {
    // An OLE container renamed to .xlsx/.docx… is a legacy Office file (or an encrypted OOXML).
    throw new DocumentParseError(
      "Fichier Office ancien format (97-2003) ou protégé par mot de passe : non pris en charge. Enregistrez-le au format .xlsx/.docx/.pptx ou PDF.",
      "legacy_format",
    );
  }
  switch (kind) {
    case "pdf":
      if (!isPdf(buffer)) throw mismatch();
      break;
    case "xlsx":
    case "docx":
    case "pptx":
      if (!isZip(buffer)) throw mismatch();
      break;
    default:
      // text formats: must not be a PDF / zip / binary
      if (isPdf(buffer.subarray(0, 8)) || isZip(buffer) || looksBinary(buffer)) throw mismatch();
  }
  return kind;
}

/** Synchronous pre-check used at upload time (size, extension, magic bytes). */
export function validateUpload(buffer: Buffer, filename: string, mime?: string): FileKind {
  return detectKind(buffer, filename, mime);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function parseDocument(input: { buffer: Buffer; filename: string; mime?: string }): Promise<ParsedDoc> {
  const buffer = Buffer.isBuffer(input.buffer) ? input.buffer : Buffer.from(input.buffer);
  const kind = detectKind(buffer, input.filename, input.mime);
  if (kind === "xlsx" || kind === "docx" || kind === "pptx") await assertZipKind(buffer, kind, input.filename);
  switch (kind) {
    case "pdf":
      return parsePdf(buffer);
    case "xlsx":
      return parseXlsx(buffer);
    case "csv":
    case "tsv":
      return parseDelimited(buffer, input.filename, kind);
    case "docx":
      return parseDocx(buffer);
    case "pptx":
      return parsePptx(buffer);
    case "html":
    case "xhtml":
      return parseHtml(decodeText(buffer), kind === "xhtml");
    case "txt":
    case "md":
      return parseText(decodeText(buffer));
  }
}

async function assertZipKind(buffer: Buffer, kind: FileKind, filename: string) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new DocumentParseError("Archive Office corrompue ou illisible.", "corrupt");
  }
  const marker = ZIP_MARKERS[kind]!;
  if (!zip.file(marker)) {
    if (zip.file("EncryptedPackage")) throw new DocumentParseError("Fichier Office protégé par mot de passe : non pris en charge.", "unsupported");
    throw new DocumentParseError(
      `Le contenu du fichier ne correspond pas à son extension (.${extensionOf(filename)}) : fichier refusé.`,
      "mismatch",
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** UTF-8 (BOM stripped) with a Windows-1252 fallback when UTF-8 is invalid. */
export function decodeText(buffer: Buffer): string {
  if (startsWith(buffer, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(buffer.subarray(2));
  if (startsWith(buffer, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(buffer.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

/** Split a long text into pseudo-pages of ~SECTION_CHARS, cutting on paragraph/line boundaries. */
export function splitSections(text: string, labelPrefix = "Section", size = SECTION_CHARS): ParsedPage[] {
  const pages: ParsedPage[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    let end = Math.min(n, i + size);
    if (end < n) {
      const window = text.slice(i + Math.floor(size * 0.6), Math.min(n, i + Math.floor(size * 1.3)));
      const base = i + Math.floor(size * 0.6);
      const para = window.lastIndexOf("\n\n");
      const line = window.lastIndexOf("\n");
      const sentence = window.lastIndexOf(". ");
      if (para >= 0) end = base + para + 2;
      else if (line >= 0) end = base + line + 1;
      else if (sentence >= 0) end = base + sentence + 2;
    }
    const chunk = text.slice(i, end).trim();
    if (chunk) pages.push({ page: pages.length + 1, label: `${labelPrefix} ${pages.length + 1}`, text: chunk });
    i = end;
  }
  if (!pages.length) pages.push({ page: 1, label: `${labelPrefix} 1`, text: "" });
  return pages;
}

async function readOfficeMeta(buffer: Buffer): Promise<ParsedDoc["meta"]> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const core = await zip.file("docProps/core.xml")?.async("string");
    if (!core) return {};
    const $ = cheerio.load(core, { xml: true });
    const pick = (sel: string) => $(sel).first().text().trim() || undefined;
    return { title: pick("dc\\:title"), author: pick("dc\\:creator"), created: pick("dcterms\\:created") };
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const OCR_WARNING = "PDF scanné : aucune couche texte, OCR requis (moteur OCR non installé)";

async function parsePdf(buffer: Buffer): Promise<ParsedDoc> {
  const { getDocumentProxy, extractText, getMeta } = await import("unpdf");
  let pdf;
  try {
    // copy: pdf.js may transfer/detach the underlying ArrayBuffer
    pdf = await getDocumentProxy(new Uint8Array(buffer));
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/password/i.test(msg)) throw new DocumentParseError("PDF protégé par mot de passe : non pris en charge.", "unsupported");
    throw new DocumentParseError("PDF corrompu ou illisible.", "corrupt");
  }
  const warnings: string[] = [];
  const meta: ParsedDoc["meta"] = {};
  try {
    const { info } = await getMeta(pdf);
    const i = info as unknown as Record<string, unknown>;
    if (typeof i.Title === "string" && i.Title.trim()) meta.title = i.Title.trim();
    if (typeof i.Author === "string" && i.Author.trim()) meta.author = i.Author.trim();
    if (typeof i.CreationDate === "string" && i.CreationDate) meta.created = pdfDate(i.CreationDate);
  } catch {
    /* metadata is optional */
  }
  const { text } = await extractText(pdf, { mergePages: false });
  const pages: ParsedPage[] = text.map((t, idx) => ({ page: idx + 1, label: `Page ${idx + 1}`, text: tidyText(t) }));
  await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();

  const meaningful = (t: string) => t.replace(/\s+/g, "").length;
  const total = pages.reduce((s, p) => s + meaningful(p.text), 0);
  const needsOcr = pages.length > 0 && total / pages.length < 25;
  if (needsOcr) warnings.push(OCR_WARNING);
  else {
    const empty = pages.filter((p) => meaningful(p.text) < 20).map((p) => p.page);
    if (empty.length)
      warnings.push(
        `Pages sans couche texte (images ou scans, non lues) : ${empty.slice(0, 30).join(", ")}${empty.length > 30 ? "…" : ""}`,
      );
  }
  if (!pages.length) warnings.push("PDF sans page.");
  return { pages, tables: [], meta, warnings, needsOcr };
}

/** "D:20250131120000+01'00'" → ISO string (best effort, undefined if unparsable). */
function pdfDate(s: string): string | undefined {
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s);
  if (!m) return undefined;
  const [, y, mo = "01", d = "01", h = "00", mi = "00", se = "00"] = m;
  return `${y}-${mo}-${d}T${h}:${mi}:${se}Z`;
}

// ---------------------------------------------------------------------------
// Spreadsheets
// ---------------------------------------------------------------------------

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "VRAI" : "FAUX";
  if (v instanceof Date) return isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((r) => r.text).join("");
    // formula: use the cached result only (never evaluated)
    if ("formula" in o || "sharedFormula" in o) return cellToString(o.result);
    if ("text" in o) return cellToString(o.text);
    if ("error" in o) return String(o.error);
    if ("result" in o) return cellToString(o.result);
  }
  return String(v);
}

function rowsToText(rows: string[][]): string {
  return rows.map((r) => r.join("\t").replace(/\t+$/, "")).join("\n");
}

async function parseXlsx(buffer: Buffer): Promise<ParsedDoc> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  try {
    // exceljs' typings expect its own Buffer type
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new DocumentParseError("Classeur Excel corrompu ou illisible.", "corrupt");
  }
  const pages: ParsedPage[] = [];
  const tables: ParsedTable[] = [];
  const warnings: string[] = [];
  let idx = 0;
  wb.eachSheet((ws) => {
    idx++;
    const rows: string[][] = [];
    const totalRows = ws.actualRowCount;
    let truncatedCols = false;
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= MAX_SHEET_ROWS) return;
      const cells: string[] = [];
      const values = row.values as unknown[]; // 1-based sparse array
      const last = Math.min(values.length - 1, MAX_SHEET_COLS);
      if (values.length - 1 > MAX_SHEET_COLS) truncatedCols = true;
      for (let c = 1; c <= last; c++) cells.push(cellToString(values[c]).replace(/[\t\r\n]+/g, " ").trim());
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) rows.push(cells);
    });
    if (totalRows > MAX_SHEET_ROWS)
      warnings.push(`Feuille « ${ws.name} » tronquée : ${MAX_SHEET_ROWS} premières lignes analysées sur ${totalRows}.`);
    if (truncatedCols) warnings.push(`Feuille « ${ws.name} » tronquée : ${MAX_SHEET_COLS} premières colonnes analysées.`);
    if (ws.state && ws.state !== "visible") warnings.push(`Feuille masquée incluse : « ${ws.name} ».`);
    pages.push({ page: idx, label: ws.name, text: rowsToText(rows) });
    if (rows.length) tables.push({ page: idx, name: ws.name, rows });
  });
  if (!pages.length) warnings.push("Classeur sans feuille.");
  const p = wb.creator || wb.title ? { author: wb.creator || undefined, title: wb.title || undefined } : {};
  const meta = { ...(await readOfficeMeta(buffer)), ...stripUndef(p) };
  if (wb.created instanceof Date && !isNaN(wb.created.getTime())) meta.created ??= wb.created.toISOString();
  return { pages, tables, meta, warnings, needsOcr: false };
}

function stripUndef<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as Partial<T>;
}

function parseDelimited(buffer: Buffer, filename: string, kind: "csv" | "tsv"): ParsedDoc {
  const text = decodeText(buffer);
  const res = Papa.parse<string[]>(text, {
    delimiter: kind === "tsv" ? "\t" : "", // "" = auto-detect (",", ";", "\t", "|")
    skipEmptyLines: "greedy",
  });
  const warnings: string[] = [];
  let rows = res.data.map((r) => r.map((c) => String(c ?? "").trim()));
  if (rows.length > MAX_CSV_ROWS) {
    warnings.push(`Fichier tronqué : ${MAX_CSV_ROWS} premières lignes analysées sur ${rows.length}.`);
    rows = rows.slice(0, MAX_CSV_ROWS);
  }
  if (res.errors.length) {
    const n = res.errors.length;
    warnings.push(`${n} ligne${n > 1 ? "s" : ""} mal formée${n > 1 ? "s" : ""} dans le fichier délimité (lecture au mieux).`);
  }
  const label = filename.replace(/\.[^.]+$/, "") || "Données";
  return {
    pages: [{ page: 1, label, text: rowsToText(rows) }],
    tables: rows.length ? [{ page: 1, name: label, rows }] : [],
    meta: {},
    warnings,
    needsOcr: false,
  };
}

// ---------------------------------------------------------------------------
// Word
// ---------------------------------------------------------------------------

async function parseDocx(buffer: Buffer): Promise<ParsedDoc> {
  const mammoth = (await import("mammoth")).default;
  let html: string;
  let messages: { type: string; message: string }[] = [];
  try {
    // HTML conversion keeps the same text as extractRawText *and* the tables.
    const r = await mammoth.convertToHtml({ buffer });
    html = r.value;
    messages = r.messages;
  } catch {
    throw new DocumentParseError("Document Word corrompu ou illisible.", "corrupt");
  }
  const parsed = htmlToDoc(cheerio.load(html), { forceSections: true });
  parsed.warnings.unshift("Document Word : pagination approximative (sections d'environ 3 000 caractères).");
  const errs = messages.filter((m) => m.type === "error").length;
  if (errs) parsed.warnings.push(`${errs} élément(s) du document Word n'ont pas pu être convertis.`);
  parsed.meta = await readOfficeMeta(buffer);
  return parsed;
}

// ---------------------------------------------------------------------------
// PowerPoint
// ---------------------------------------------------------------------------

async function parsePptx(buffer: Buffer): Promise<ParsedDoc> {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .map((f) => ({ f, m: /^ppt\/slides\/slide(\d+)\.xml$/.exec(f) }))
    .filter((x): x is { f: string; m: RegExpExecArray } => !!x.m)
    .sort((a, b) => Number(a.m[1]) - Number(b.m[1]));
  // Presentation order comes from presentation.xml → rels; fall back to file numbering.
  const ordered = await slideOrder(zip, slideFiles.map((s) => s.f));
  const pages: ParsedPage[] = [];
  const tables: ParsedTable[] = [];
  for (const [i, file] of ordered.entries()) {
    const xml = (await zip.file(file)?.async("string")) ?? "";
    const $ = cheerio.load(xml, { xml: true });
    const page = i + 1;
    $("a\\:tbl").each((_, tbl) => {
      const rows: string[][] = [];
      $(tbl)
        .find("a\\:tr")
        .each((_, tr) => {
          rows.push(
            $(tr)
              .find("a\\:tc")
              .toArray()
              .map((tc) => $(tc).find("a\\:t").toArray().map((t) => $(t).text()).join(" ").trim()),
          );
        });
      if (rows.length) tables.push({ page, name: `Tableau diapositive ${page}`, rows });
    });
    const paras = $("a\\:p")
      .toArray()
      .map((p) => $(p).find("a\\:t").toArray().map((t) => $(t).text()).join(""))
      .filter((t) => t.trim());
    pages.push({ page, label: `Diapositive ${page}`, text: tidyText(paras.join("\n")) });
  }
  const warnings: string[] = [];
  if (!pages.length) warnings.push("Présentation sans diapositive.");
  return { pages, tables, meta: await readOfficeMeta(buffer), warnings, needsOcr: false };
}

async function slideOrder(zip: JSZip, fallback: string[]): Promise<string[]> {
  try {
    const pres = await zip.file("ppt/presentation.xml")?.async("string");
    const rels = await zip.file("ppt/_rels/presentation.xml.rels")?.async("string");
    if (!pres || !rels) return fallback;
    const $r = cheerio.load(rels, { xml: true });
    const target = new Map<string, string>();
    $r("Relationship").each((_, el) => {
      const t = $r(el).attr("Target") ?? "";
      target.set($r(el).attr("Id") ?? "", t.startsWith("/") ? t.slice(1) : `ppt/${t.replace(/^\.\//, "")}`);
    });
    const $p = cheerio.load(pres, { xml: true });
    const order = $p("p\\:sldId")
      .toArray()
      .map((el) => target.get($p(el).attr("r:id") ?? ""))
      .filter((f): f is string => !!f && !!zip.file(f));
    return order.length ? order : fallback;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// HTML / iXBRL
// ---------------------------------------------------------------------------

// Private-use sentinels inserted into the DOM to locate page breaks, tables
// and iXBRL facts in the extracted text (removed afterwards).
const PAGE_BREAK = "\uE000";
const TABLE_OPEN = "\uE010";
const FACT_OPEN = "\uE020";
const MARK_CLOSE = "\uE011";
const MARKER_RE = /[\uE010\uE020](\d+)\uE011/g;

const BLOCK_TAGS =
  "p,div,br,tr,li,ul,ol,h1,h2,h3,h4,h5,h6,table,section,article,header,footer,blockquote,pre,dd,dt,hr,caption,figure";

function parseHtml(html: string, xhtml: boolean): ParsedDoc {
  const $ = cheerio.load(html, { xml: false });
  const isIxbrl = xhtml || $("ix\\:nonfraction, ix\\:nonFraction").length > 0;
  const doc = htmlToDoc($, { ixbrl: isIxbrl });
  const title = $("title").first().text().trim();
  if (title) doc.meta.title = title;
  return doc;
}

/**
 * Convert a loaded DOM to pages + tables. Page breaks come from CSS
 * page-break/break-before/after styles (EDGAR filings) or fall back to ~3000
 * char sections.
 */
function htmlToDoc($: CheerioAPI, opts: { ixbrl?: boolean; forceSections?: boolean }): ParsedDoc {
  const warnings: string[] = [];
  // Untrusted content: drop executable / non-visible parts entirely.
  $("script, style, noscript, template, iframe, object, embed, svg, ix\\:header, link, meta").remove();

  // iXBRL numeric facts (kept verbatim as published)
  const facts: string[][] = [];
  if (opts.ixbrl) {
    $("ix\\:nonfraction").each((i, el) => {
      const a = (n: string) => $(el).attr(n) ?? $(el).attr(n.toLowerCase()) ?? "";
      facts.push([a("name"), a("contextRef"), a("unitRef"), a("scale"), a("decimals"), a("sign"), $(el).text().trim()]);
      $(el).before(`${FACT_OPEN}${i}${MARK_CLOSE}`);
    });
  }

  // Tables
  const tableRows: string[][][] = [];
  $("table").each((_, tbl) => {
    if ($(tbl).parents("table").length) return; // nested tables are part of the parent
    if (tableRows.length >= MAX_HTML_TABLES) return;
    const rows: string[][] = [];
    $(tbl)
      .find("tr")
      .each((_, tr) => {
        const cells = $(tr)
          .children("td,th")
          .toArray()
          .map((c) => $(c).text().replace(MARKER_RE, "").replace(/[\uE000-\uE0FF]/g, "").replace(/\s+/g, " ").trim());
        // EDGAR splits "$" / ")" into separate cells: merge them into the neighbouring value
        const merged: string[] = [];
        for (const c of cells) {
          if ((c === ")" || c === "%" || c === ")%") && merged.length) merged[merged.length - 1] += c;
          else if (merged.length && /^[$€£(]$/.test(merged[merged.length - 1])) merged[merged.length - 1] += c;
          else merged.push(c);
        }
        const clean = merged.filter((c, i) => c !== "" || i === 0);
        if (clean.some((c) => c)) rows.push(clean);
      });
    if (rows.length >= 2 || (rows.length === 1 && rows[0].length >= 2)) {
      $(tbl).before(`${TABLE_OPEN}${tableRows.length}${MARK_CLOSE}`);
      tableRows.push(rows);
    }
  });

  // Page breaks (EDGAR: <hr style="page-break-after:always">, <div style="page-break-before:always">)
  let breaks = 0;
  $("[style]").each((_, el) => {
    const st = ($(el).attr("style") ?? "").toLowerCase().replace(/\s+/g, "");
    if (/page-break-before:always|break-before:page/.test(st)) {
      $(el).before(PAGE_BREAK);
      breaks++;
    } else if (/page-break-after:always|break-after:page/.test(st)) {
      $(el).after(PAGE_BREAK);
      breaks++;
    }
  });

  $("td,th").append("\t");
  $(BLOCK_TAGS).append("\n");
  const raw = ($("body").length ? $("body").text() : $.root().text()).replace(/ /g, " ");
  const text = raw
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, (m) => (m.includes("\t") ? "\t" : " ")).replace(/^\s+|\s+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

  let pages: ParsedPage[];
  if (!opts.forceSections && breaks >= 2) {
    pages = text
      .split(PAGE_BREAK)
      .map((t) => t.trim())
      .filter((t, i, arr) => t.replace(MARKER_RE, "").trim() || (i === 0 && arr.length === 1))
      .map((t, i) => ({ page: i + 1, label: `Page ${i + 1}`, text: t }));
  } else {
    pages = splitSections(text.replace(new RegExp(PAGE_BREAK, "g"), "\n"));
  }

  // Locate tables & facts via their markers, then strip markers.
  const tables: ParsedTable[] = [];
  const factsByPage = new Map<number, string[][]>();
  for (const p of pages) {
    for (const m of p.text.matchAll(MARKER_RE)) {
      const id = Number(m[1]);
      if (m[0].startsWith(TABLE_OPEN)) tables.push({ page: p.page, rows: tableRows[id] });
      else {
        const arr = factsByPage.get(p.page) ?? [];
        arr.push(facts[id]);
        factsByPage.set(p.page, arr);
      }
    }
    p.text = tidyText(p.text.replace(MARKER_RE, "").replace(/[\uE000-\uE0FF]/g, ""));
  }
  // A marker split across a section boundary is lost: re-attach orphans to page 1.
  const seen = new Set(tables.map((t) => t.rows));
  tableRows.forEach((rows) => !seen.has(rows) && tables.push({ page: 1, rows }));
  tables.sort((a, b) => a.page - b.page);

  if (facts.length) {
    const header = ["name", "contextRef", "unitRef", "scale", "decimals", "sign", "value"];
    let located = 0;
    for (const [page, rows] of [...factsByPage.entries()].sort((a, b) => a[0] - b[0])) {
      located += rows.length;
      tables.push({ page, name: "Faits iXBRL (ix:nonFraction)", rows: [header, ...rows] });
    }
    if (located < facts.length) warnings.push(`${facts.length - located} fait(s) iXBRL n'ont pas pu être localisés sur une page.`);
  }
  tables.sort((a, b) => a.page - b.page);
  return { pages, tables, meta: {}, warnings, needsOcr: false };
}

// ---------------------------------------------------------------------------
// Plain text / Markdown
// ---------------------------------------------------------------------------

function parseText(text: string): ParsedDoc {
  return { pages: splitSections(tidyText(text)), tables: [], meta: {}, warnings: [], needsOcr: false };
}
