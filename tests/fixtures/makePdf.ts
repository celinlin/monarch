/**
 * Minimal, valid, multi-page PDF generator for tests (offline, no dependency).
 * Each page is a list of text lines drawn with Helvetica (WinAnsiEncoding,
 * so French accents in Latin-1 work). Pass `null` as a page to create a page
 * without any text layer (simulates a scanned page).
 */
export function makePdf(pages: (string[] | null)[], info: { title?: string; author?: string } = {}): Buffer {
  const objects: string[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length; // object number
  };
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

  const catalogId = add(""); // placeholder, filled later
  const pagesId = add("");
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const pageIds: number[] = [];
  for (const lines of pages) {
    let stream: string;
    if (lines) {
      const ops = ["BT", "/F1 11 Tf", "14 TL", "50 790 Td"];
      for (const l of lines) ops.push(`(${esc(l)}) Tj T*`);
      ops.push("ET");
      stream = ops.join("\n");
    } else {
      // a filled rectangle only: no text layer
      stream = "0.5 g 50 50 400 600 re f";
    }
    const contentId = add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
    pageIds.push(
      add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`),
    );
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const infoParts = [info.title ? `/Title (${esc(info.title)})` : "", info.author ? `/Author (${esc(info.author)})` : ""].filter(Boolean);
  const infoId = infoParts.length ? add(`<< ${infoParts.join(" ")} >>`) : 0;

  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R${infoId ? ` /Info ${infoId} 0 R` : ""} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
