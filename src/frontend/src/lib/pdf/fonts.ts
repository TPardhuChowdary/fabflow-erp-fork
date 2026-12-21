// jsPDF's built-in fonts only cover Windows-1252. Everything else (the rupee
// sign above all) is drawn with a small bundled fallback font (DejaVu Sans
// subset, public/fonts/), fetched only when a document actually needs it.

const CP1252_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

/** True when the standard PDF fonts can draw this character. */
export function isStandardGlyph(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return c <= 0xff || CP1252_EXTRA.has(c);
}

export function needsFallback(text: string): boolean {
  for (const ch of text) if (!isStandardGlyph(ch)) return true;
  return false;
}

const FILES = {
  normal: "/fonts/fabflow-fallback-regular.ttf",
  bold: "/fonts/fabflow-fallback-bold.ttf",
} as const;

export const FALLBACK_FAMILY = "FabflowFallback";

const cache: Partial<Record<"normal" | "bold", string>> = {};

async function fetchBinary(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok)
    throw new Error(`Could not load PDF font ${url} (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return s;
}

export async function registerFallbackFonts(doc: any): Promise<void> {
  for (const style of ["normal", "bold"] as const) {
    cache[style] ??= await fetchBinary(FILES[style]);
    const vfs = `${FALLBACK_FAMILY}-${style}.ttf`;
    doc.addFileToVFS(vfs, cache[style]);
    doc.addFont(vfs, FALLBACK_FAMILY, style, undefined, "Identity-H");
  }
}
