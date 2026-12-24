// Text of a PDF, Word or text file, cut into knowledge-base sized pieces.
const MAX = 6000;

export function splitText(text: string, max = MAX): string[] {
  const out: string[] = [];
  let part = "";
  for (const para of text.replace(/\r/g, "").split(/\n\s*\n/)) {
    let p = para.trim();
    if (!p) continue;
    if (part && part.length + p.length + 2 > max) {
      out.push(part);
      part = "";
    }
    while (p.length > max) {
      out.push(p.slice(0, max));
      p = p.slice(max);
    }
    part = part ? `${part}\n\n${p}` : p;
  }
  if (part) out.push(part);
  return out;
}

export async function fileText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) {
    const { loadPdf } = await import("../drawingEditor/lib/pdfRenderer");
    const doc = await loadPdf(file);
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(
        content.items
          .map((t) => ("str" in t ? t.str + (t.hasEOL ? "\n" : " ") : ""))
          .join(""),
      );
    }
    return pages.join("\n\n");
  }
  if (name.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    return (
      await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
    ).value;
  }
  if (name.endsWith(".txt") || name.endsWith(".md")) return file.text();
  throw new Error("Use a PDF, Word (.docx) or text file.");
}
