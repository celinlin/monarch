/**
 * Page chunking for full-text (and later semantic) retrieval.
 * Chunks never cross page boundaries so every hit keeps an exact page reference.
 * Offsets (`start`, `end`) index into the page text as stored in document_pages.
 */

export interface PageChunk {
  page: number;
  ord: number;
  start: number;
  end: number;
  text: string;
}

export interface ChunkOptions {
  size?: number;
  overlap?: number;
}

/** Positions right after a sentence end or paragraph break (candidate cut points). */
function boundaries(text: string): number[] {
  const out: number[] = [];
  const re = /[.!?;:](?=\s)|\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push(m.index + 1);
  return out;
}

export function chunkText(text: string, opts: ChunkOptions = {}): Omit<PageChunk, "page">[] {
  const size = opts.size ?? 900;
  const overlap = Math.min(opts.overlap ?? 150, Math.floor(size / 2));
  const n = text.length;
  const out: Omit<PageChunk, "page">[] = [];
  if (!text.trim()) return out;
  const bounds = boundaries(text);
  // largest boundary b with lo < b <= hi (binary search)
  const lastBoundary = (lo: number, hi: number): number | null => {
    let l = 0;
    let r = bounds.length - 1;
    let best: number | null = null;
    while (l <= r) {
      const mid = (l + r) >> 1;
      if (bounds[mid] <= hi) {
        if (bounds[mid] > lo) best = bounds[mid];
        l = mid + 1;
      } else r = mid - 1;
    }
    return best;
  };

  let start = 0;
  while (start < n) {
    while (start < n && /\s/.test(text[start])) start++;
    if (start >= n) break;
    let end = Math.min(n, start + size);
    if (end < n) {
      // prefer a sentence boundary in the second half of the window, then whitespace
      const b = lastBoundary(start + Math.floor(size / 2), end);
      if (b !== null) end = b;
      else {
        const sp = text.lastIndexOf(" ", end);
        if (sp > start + size / 2) end = sp;
      }
    }
    let e = end;
    while (e > start && /\s/.test(text[e - 1])) e--;
    out.push({ ord: out.length, start, end: e, text: text.slice(start, e) });
    if (end >= n) break;
    // next chunk starts ~overlap chars before the cut, aligned on a sentence/word start
    let next = end - overlap;
    const b = lastBoundary(end - Math.floor(overlap * 1.5), end - Math.floor(overlap / 2));
    if (b !== null && b > start) next = b;
    else {
      const sp = text.indexOf(" ", next);
      if (sp > start && sp < end) next = sp + 1;
    }
    start = Math.max(next, start + 1);
  }
  return out;
}

export function chunkPages(pages: { page: number; text: string }[], opts?: ChunkOptions): PageChunk[] {
  const out: PageChunk[] = [];
  for (const p of pages) for (const c of chunkText(p.text, opts)) out.push({ ...c, page: p.page });
  return out;
}
