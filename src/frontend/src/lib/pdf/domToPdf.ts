// HTML -> real, vector PDF, entirely in the browser (no service, no raster).
//
// The document is laid out by the browser itself inside a hidden iframe that
// uses the SAME template the Print buttons write (Arial, 15mm A4 margins,
// collapsed tables), so Download and Print cannot drift apart. We then walk the
// laid-out DOM and replay it into jsPDF: backgrounds, borders, images and text
// (each text line drawn as real text, so it stays selectable and searchable).
// Page breaks fall between table rows / text lines (see pagination.ts).
//
// Not supported (none are used by the document renderers): CSS gradients,
// box-shadow, transforms, ::before/::after content, list bullets, overflow
// clipping, non-Latin scripts beyond the bundled fallback font.

import {
  FALLBACK_FAMILY,
  isStandardGlyph,
  registerFallbackFonts,
} from "./fonts";
import { type Header, type Span, planPages } from "./pagination";

const PX = 0.75; // CSS px -> PDF pt
const MM_PT = 72 / 25.4;
const A4_W = 595.28;
const A4_H = 841.89;
const MARGIN_PT = 15 * MM_PT;
const CONTENT_W_PX = (A4_W - 2 * MARGIN_PT) / PX;
const BAND_PX = (A4_H - 2 * MARGIN_PT) / PX;

// Mirrors the print window the page-level Print buttons open (no DOCTYPE, so
// the same quirks-mode layout) with @media print { body { padding: 0 } } applied.
const TEMPLATE_CSS =
  "body{font-family:Arial,sans-serif;padding:0;color:#000;background:#fff;}table{border-collapse:collapse;width:100%;}img{max-width:100%;height:auto;}";

type RGBA = [number, number, number, number];

type Op =
  | {
      k: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      c: RGBA;
      r: number;
    }
  | {
      k: "dash";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      lw: number;
      c: RGBA;
      dash: number[];
    }
  | {
      k: "img";
      x: number;
      y: number;
      w: number;
      h: number;
      data: string;
      fmt: "PNG" | "JPEG";
      alias: string;
    }
  | {
      k: "text";
      x: number;
      y: number; // baseline
      top: number;
      w: number;
      text: string;
      size: number;
      family: string;
      bold: boolean;
      italic: boolean;
      fallback: boolean;
      c: RGBA;
      spacing: number;
      underline: boolean;
      strike: boolean;
    };

export function parseColor(s: string): RGBA | null {
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1]
    .split(/[ ,/]+/)
    .filter(Boolean)
    .map(Number);
  if (p.length < 3 || p.some(Number.isNaN)) return null;
  return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
}

function opTop(o: Op): number {
  return o.k === "dash" ? Math.min(o.y1, o.y2) : o.k === "text" ? o.top : o.y;
}
function opBottom(o: Op): number {
  return o.k === "dash"
    ? Math.max(o.y1, o.y2)
    : o.k === "text"
      ? o.top + o.size * 1.3
      : o.y + o.h;
}

// ── images ────────────────────────────────────────────────────────────────

const imageCache = new Map<
  string,
  { data: string; fmt: "PNG" | "JPEG" } | null
>();

async function rasterize(
  src: CanvasImageSource,
  w: number,
  h: number,
  jpeg: boolean,
): Promise<{ data: string; fmt: "PNG" | "JPEG" }> {
  const scale = Math.min(1, 1600 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  if (jpeg) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  return jpeg
    ? { data: canvas.toDataURL("image/jpeg", 0.92), fmt: "JPEG" }
    : { data: canvas.toDataURL("image/png"), fmt: "PNG" };
}

async function imageData(
  img: HTMLImageElement,
  boxW: number,
  boxH: number,
): Promise<{ data: string; fmt: "PNG" | "JPEG" } | null> {
  const key = img.currentSrc || img.src;
  if (imageCache.has(key)) return imageCache.get(key) ?? null;
  const w = img.naturalWidth || Math.round(boxW * 2);
  const h = img.naturalHeight || Math.round(boxH * 2);
  const jpeg = /^data:image\/jpe?g|\.jpe?g(\?|$)/i.test(key);
  let out: { data: string; fmt: "PNG" | "JPEG" } | null = null;
  try {
    out = await rasterize(img, w, h, jpeg);
  } catch {
    // Cross-origin without CORS taints the canvas: re-fetch the bytes instead.
    try {
      const blob = await (await fetch(key)).blob();
      const bmp = await createImageBitmap(blob);
      out = await rasterize(
        bmp,
        bmp.width,
        bmp.height,
        blob.type === "image/jpeg",
      );
    } catch {
      out = null;
    }
  }
  imageCache.set(key, out);
  return out;
}

// ── layout walk ───────────────────────────────────────────────────────────

/** WebKit can report rects at a different scale than the CSS px it computes
 * styles in (Safari page zoom, "zoom text only"). Trusting those rects shifted
 * every coordinate (2x in one real Safari download: clipped right half, blank
 * space, extra page). Measure both factors in the document being rendered:
 * `box` = rect px per CSS px, `text` = drawn text size / computed font size. */
function measureScale(doc: Document): { box: number; text: number } {
  const probe = doc.createElement("div");
  probe.style.cssText =
    "position:absolute;left:0;top:0;width:500px;height:10px;margin:0;padding:0;border:0;visibility:hidden";
  const word = doc.createElement("span");
  word.style.cssText =
    "position:absolute;left:0;top:0;font:100px Arial;letter-spacing:0;white-space:nowrap;visibility:hidden";
  word.textContent = "Hamburgefonstiv 0123456789";
  doc.body.append(probe, word);
  const box = probe.getBoundingClientRect().width / 500 || 1;
  const ctx = doc.createElement("canvas").getContext("2d");
  let text = 1;
  if (ctx) {
    ctx.font = "100px Arial";
    const expected = ctx.measureText(word.textContent).width;
    if (expected) text = word.getBoundingClientRect().width / box / expected;
  }
  probe.remove();
  word.remove();
  // a few percent is ordinary font-metric noise, not zoom
  return { box, text: Math.abs(text - 1) < 0.05 ? 1 : text };
}

const ascentCache = new Map<string, number>();
function fontAscent(fontCss: string): number {
  let a = ascentCache.get(fontCss);
  if (a === undefined) {
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) ctx.font = fontCss;
    const m = ctx?.measureText("Hg");
    a =
      m?.fontBoundingBoxAscent ??
      Number.parseFloat(fontCss.match(/([\d.]+)px/)?.[1] ?? "13") * 0.9;
    ascentCache.set(fontCss, a);
  }
  return a;
}

function pdfFamily(cssFamily: string): string {
  const first = cssFamily
    .split(",")[0]
    .replace(/["']/g, "")
    .trim()
    .toLowerCase();
  if (/courier|mono/.test(first)) return "courier";
  if (/times|georgia|garamond|^serif$/.test(first)) return "times";
  return "helvetica";
}

function applyTransform(s: string, t: string): string {
  if (t === "uppercase") return s.toUpperCase();
  if (t === "lowercase") return s.toLowerCase();
  if (t === "capitalize")
    return s.replace(/(^|\s)(\S)/g, (_m, a, b) => a + b.toUpperCase());
  return s;
}

/** Start offsets of each visual line of a text node (binary search on line count). */
function lineStarts(node: Text, range: Range): number[] {
  const n = node.length;
  const count = (i: number) => {
    range.setStart(node, 0);
    range.setEnd(node, i);
    const tops = new Set<number>();
    for (const r of Array.from(range.getClientRects()))
      if (r.width > 0) tops.add(Math.round(r.top));
    return tops.size;
  };
  const total = count(n);
  const starts = [0];
  let lo = 1;
  for (let k = 2; k <= total; k++) {
    let a = lo;
    let b = n;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (count(mid) >= k) b = mid;
      else a = mid + 1;
    }
    starts.push(a - 1);
    lo = a;
  }
  return starts;
}

interface Walk {
  ops: Op[];
  atomics: Span[];
  headers: (Header & { opStart: number; opEnd: number; top: number })[];
  maxBottom: number;
  maxRight: number;
  needsFallback: boolean;
  skippedImages: number;
}

async function walk(doc: Document): Promise<Walk> {
  const win = doc.defaultView as Window;
  const out: Walk = {
    ops: [],
    atomics: [],
    headers: [],
    maxBottom: 0,
    maxRight: 0,
    needsFallback: false,
    skippedImages: 0,
  };
  const range = doc.createRange();
  const pending: Promise<void>[] = [];
  const scale = measureScale(doc);
  /** Every position read goes through here, so all ops are in CSS px. */
  const rectOf = (x: Element | Range): DOMRect => {
    const r = x.getBoundingClientRect();
    const k = scale.box;
    return new DOMRect(r.left / k, r.top / k, r.width / k, r.height / k);
  };

  const bump = (r: { bottom: number; right: number }) => {
    if (r.bottom > out.maxBottom) out.maxBottom = r.bottom;
    if (r.right > out.maxRight) out.maxRight = r.right;
  };

  function paintBox(el: Element, cs: CSSStyleDeclaration) {
    const r = rectOf(el);
    if (r.width <= 0 || r.height <= 0) return;
    const bg = parseColor(cs.backgroundColor);
    const radius = Number.parseFloat(cs.borderTopLeftRadius) || 0;
    if (bg && bg[3] > 0)
      out.ops.push({
        k: "rect",
        x: r.left,
        y: r.top,
        w: r.width,
        h: r.height,
        c: bg,
        r: radius,
      });
    const side = (name: "Top" | "Right" | "Bottom" | "Left") => {
      const w = Number.parseFloat(
        cs.getPropertyValue(`border-${name.toLowerCase()}-width`),
      );
      const style = cs.getPropertyValue(`border-${name.toLowerCase()}-style`);
      const c = parseColor(
        cs.getPropertyValue(`border-${name.toLowerCase()}-color`),
      );
      if (
        !(w > 0) ||
        style === "none" ||
        style === "hidden" ||
        !c ||
        c[3] === 0
      )
        return;
      const dashed = style === "dashed" || style === "dotted";
      const horizontal = name === "Top" || name === "Bottom";
      const y = name === "Top" ? r.top + w / 2 : r.bottom - w / 2;
      const x = name === "Left" ? r.left + w / 2 : r.right - w / 2;
      if (dashed) {
        out.ops.push({
          k: "dash",
          x1: horizontal ? r.left : x,
          y1: horizontal ? y : r.top,
          x2: horizontal ? r.right : x,
          y2: horizontal ? y : r.bottom,
          lw: w,
          c,
          dash: style === "dotted" ? [w, w * 2] : [w * 3, w * 2],
        });
      } else if (horizontal) {
        out.ops.push({
          k: "rect",
          x: r.left,
          y: name === "Top" ? r.top : r.bottom - w,
          w: r.width,
          h: w,
          c,
          r: 0,
        });
      } else {
        out.ops.push({
          k: "rect",
          x: name === "Left" ? r.left : r.right - w,
          y: r.top,
          w,
          h: r.height,
          c,
          r: 0,
        });
      }
    };
    side("Top");
    side("Right");
    side("Bottom");
    side("Left");
  }

  function text(node: Text, parent: Element) {
    const cs = win.getComputedStyle(parent);
    if (cs.visibility === "hidden" || cs.display === "none") return;
    const color = parseColor(cs.color) ?? [0, 0, 0, 1];
    if (color[3] === 0) return;
    const data = node.data;
    if (!/\S/.test(data)) return;
    const size = (Number.parseFloat(cs.fontSize) || 13) * scale.text;
    const bold =
      Number.parseInt(cs.fontWeight, 10) >= 600 || cs.fontWeight === "bold";
    const italic = cs.fontStyle === "italic" || cs.fontStyle === "oblique";
    const family = pdfFamily(cs.fontFamily);
    const ascent = fontAscent(
      `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}px ${cs.fontFamily}`,
    );
    const preserve = cs.whiteSpace.startsWith("pre");
    const spacing = (Number.parseFloat(cs.letterSpacing) || 0) * PX;
    const deco = cs.textDecorationLine || "";
    const starts = lineStarts(node, range);
    for (let li = 0; li < starts.length; li++) {
      const s0 = starts[li];
      const e0 = li + 1 < starts.length ? starts[li + 1] : data.length;
      // trim collapsed whitespace at the line edges
      let s = s0;
      let e = e0;
      while (s < e && /\s/.test(data[s])) s++;
      while (e > s && /\s/.test(data[e - 1])) e--;
      if (s >= e) continue;
      // split the line into runs the standard fonts can / cannot draw
      const runs: { a: number; b: number; fb: boolean }[] = [];
      for (let i = s; i < e; ) {
        const cp = data.codePointAt(i) ?? 0;
        const len = cp > 0xffff ? 2 : 1;
        const fb =
          !isStandardGlyph(String.fromCodePoint(cp)) && !/\s/.test(data[i]);
        const last = runs[runs.length - 1];
        if (last && last.fb === fb) last.b = i + len;
        else runs.push({ a: i, b: i + len, fb });
        i += len;
      }
      let baseline: number | null = null;
      const placed: {
        rect: DOMRect;
        run: { a: number; b: number; fb: boolean };
      }[] = [];
      for (const run of runs) {
        range.setStart(node, run.a);
        range.setEnd(node, run.b);
        const rect = rectOf(range);
        if (rect.width <= 0) continue;
        placed.push({ rect, run });
        if (baseline === null && !run.fb) baseline = rect.top + ascent;
      }
      for (const { rect, run } of placed) {
        let str = data.slice(run.a, run.b);
        if (!preserve) str = str.replace(/\s+/g, " ");
        str = applyTransform(str, cs.textTransform);
        if (run.fb) out.needsFallback = true;
        const lineTop = rect.top;
        out.ops.push({
          k: "text",
          x: rect.left,
          y: baseline ?? rect.top + ascent,
          top: lineTop,
          w: rect.width,
          text: str,
          size,
          family,
          bold,
          italic,
          fallback: run.fb,
          c: color,
          spacing,
          underline: deco.includes("underline"),
          strike: deco.includes("line-through"),
        });
        bump(rect);
      }
      if (placed.length) {
        const first = placed[0].rect;
        const last = placed[placed.length - 1].rect;
        out.atomics.push({
          top: Math.min(first.top, last.top),
          bottom: Math.max(first.bottom, last.bottom),
        });
      }
    }
  }

  function image(img: HTMLImageElement, cs: CSSStyleDeclaration) {
    const r = rectOf(img);
    if (r.width <= 0 || r.height <= 0) return;
    out.atomics.push({ top: r.top, bottom: r.bottom });
    pending.push(
      (async () => {
        const bl =
          Number.parseFloat(cs.borderLeftWidth) +
          Number.parseFloat(cs.paddingLeft);
        const bt =
          Number.parseFloat(cs.borderTopWidth) +
          Number.parseFloat(cs.paddingTop);
        const br =
          Number.parseFloat(cs.borderRightWidth) +
          Number.parseFloat(cs.paddingRight);
        const bb =
          Number.parseFloat(cs.borderBottomWidth) +
          Number.parseFloat(cs.paddingBottom);
        let x = r.left + bl;
        let y = r.top + bt;
        let w = r.width - bl - br;
        let h = r.height - bt - bb;
        const d = await imageData(img, w, h);
        if (!d) {
          out.skippedImages++;
          return;
        }
        const nw = img.naturalWidth || w;
        const nh = img.naturalHeight || h;
        if (
          (cs.objectFit === "contain" || cs.objectFit === "scale-down") &&
          nw &&
          nh
        ) {
          const k = Math.min(
            w / nw,
            h / nh,
            cs.objectFit === "scale-down" ? 1 : Number.POSITIVE_INFINITY,
          );
          const dw = nw * k;
          const dh = nh * k;
          x += (w - dw) / 2;
          y += (h - dh) / 2;
          w = dw;
          h = dh;
        }
        out.ops.push({
          k: "img",
          x,
          y,
          w,
          h,
          data: d.data,
          fmt: d.fmt,
          alias: `${d.data.length}:${d.data.slice(-48)}`,
        });
        bump({ bottom: y + h, right: x + w });
      })(),
    );
  }

  function visit(el: Element) {
    const cs = win.getComputedStyle(el);
    if (cs.display === "none") return;
    const tag = el.tagName;
    if (
      tag === "SCRIPT" ||
      tag === "STYLE" ||
      tag === "NOSCRIPT" ||
      tag === "HEAD"
    )
      return;
    const opStart = out.ops.length;
    // <body> fills the quirks-mode viewport, so it says nothing about content height
    if (cs.visibility !== "hidden" && tag !== "BODY") {
      paintBox(el, cs);
      const r = rectOf(el);
      // a table or block wider than the page must count, so it can be fitted
      bump(r);
      if (
        tag === "TR" ||
        cs.breakInside === "avoid" ||
        cs.getPropertyValue("page-break-inside") === "avoid"
      ) {
        out.atomics.push({ top: r.top, bottom: r.bottom });
      }
      if (tag === "IMG") image(el as HTMLImageElement, cs);
    }
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3) text(child as Text, el);
      else if (child.nodeType === 1) visit(child as Element);
    }
    if (tag === "THEAD" && cs.display === "table-header-group") {
      const r = rectOf(el);
      const table = el.closest("table");
      const t = table ? rectOf(table) : null;
      if (t && r.height > 0) {
        out.headers.push({
          tableTop: t.top,
          tableBottom: t.bottom,
          height: r.height,
          top: r.top,
          opStart,
          opEnd: out.ops.length,
        });
      }
    }
  }

  visit(doc.body);
  await Promise.all(pending);
  return out;
}

// ── page setup ────────────────────────────────────────────────────────────

async function layout(
  html: string,
): Promise<{ frame: HTMLIFrameElement; doc: Document }> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${CONTENT_W_PX}px;height:1200px;border:0;visibility:hidden;pointer-events:none`;
  document.body.appendChild(frame);
  const doc = frame.contentDocument as Document;
  doc.open();
  doc.write(
    `<html><head><meta charset="utf-8"><style>${TEMPLATE_CSS}</style></head><body>${html}</body></html>`,
  );
  doc.close();
  const deadline = Date.now() + 10_000;
  while (
    Date.now() < deadline &&
    !Array.from(doc.images).every((i) => i.complete)
  ) {
    await new Promise((r) => setTimeout(r, 40));
  }
  await Promise.all(
    Array.from(doc.images).map((i) => i.decode().catch(() => undefined)),
  );
  await doc.fonts?.ready;
  return { frame, doc };
}

export interface PdfResult {
  blob: Blob;
  pages: number;
  skippedImages: number;
}

/** Render print-ready HTML (a document's inner HTML) to a PDF. */
export async function htmlToPdf(
  html: string,
  title = "Document",
): Promise<PdfResult> {
  const { frame, doc } = await layout(html);
  try {
    const walked = await walk(doc);
    const total = Math.max(walked.maxBottom, 1);
    // Anything wider than the printable area (an unbreakable string, a wide
    // table) is scaled to fit: never clipped.
    const fit = Math.min(1, CONTENT_W_PX / Math.max(walked.maxRight - 1, 1));
    const px = PX * fit;
    const pages = planPages(
      total,
      BAND_PX / fit,
      walked.atomics,
      walked.headers,
    );
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({
      unit: "pt",
      format: "a4",
      orientation: "portrait",
      compress: true,
    });
    pdf.setProperties({ title, creator: "FabFlow ERP" });
    if (walked.needsFallback) await registerFallbackFonts(pdf);
    const GState = (
      pdf as unknown as { GState: new (o: { opacity: number }) => unknown }
    ).GState;

    const GS = (a: number) => new GState({ opacity: a }) as never;
    const paintOp = (
      o: Op,
      X: (x: number) => number,
      Y: (y: number) => number,
    ) => {
      if (o.k === "rect") {
        pdf.setGState(GS(o.c[3]));
        pdf.setFillColor(o.c[0], o.c[1], o.c[2]);
        if (o.r > 0)
          pdf.roundedRect(
            X(o.x),
            Y(o.y),
            o.w * px,
            o.h * px,
            o.r * px,
            o.r * px,
            "F",
          );
        else pdf.rect(X(o.x), Y(o.y), o.w * px, o.h * px, "F");
      } else if (o.k === "dash") {
        pdf.setGState(GS(o.c[3]));
        pdf.setDrawColor(o.c[0], o.c[1], o.c[2]);
        pdf.setLineWidth(o.lw * px);
        pdf.setLineDashPattern(
          o.dash.map((d) => d * px),
          0,
        );
        pdf.line(X(o.x1), Y(o.y1), X(o.x2), Y(o.y2));
        pdf.setLineDashPattern([], 0);
      } else if (o.k === "img") {
        pdf.addImage(
          o.data,
          o.fmt,
          X(o.x),
          Y(o.y),
          o.w * px,
          o.h * px,
          o.alias,
          "FAST",
        );
      } else {
        drawText(pdf, o, X(o.x), Y(o.y), px);
      }
    };

    pages.forEach((page, idx) => {
      if (idx > 0) pdf.addPage();
      pdf.saveGraphicsState();
      pdf.rect(0, MARGIN_PT, A4_W, A4_H - 2 * MARGIN_PT, null);
      pdf.clip();
      pdf.discardPath();
      const X = (x: number) => MARGIN_PT + x * px;
      // repeated table headers sit at the top of the page; content shifts below them
      let used = 0;
      for (const hi of page.repeat) {
        const h = walked.headers[hi];
        const base = used;
        for (const o of walked.ops.slice(h.opStart, h.opEnd)) {
          paintOp(o, X, (y) => MARGIN_PT + (y - h.top + base) * px);
        }
        used += h.height;
      }
      const Y = (y: number) => MARGIN_PT + (y - page.top + page.offset) * px;
      for (const o of walked.ops) {
        if (opBottom(o) <= page.top || opTop(o) >= page.bottom) continue;
        // atomic pieces (text) belong to exactly one page
        if (o.k === "text" && !(o.top >= page.top - 0.5 && o.top < page.bottom))
          continue;
        paintOp(o, X, Y);
      }
      pdf.restoreGraphicsState();
    });
    return {
      blob: pdf.output("blob"),
      pages: pages.length,
      skippedImages: walked.skippedImages,
    };
  } finally {
    frame.remove();
  }
}

function drawText(
  pdf: any,
  o: Extract<Op, { k: "text" }>,
  x: number,
  y: number,
  px: number,
) {
  const style =
    o.bold && o.italic
      ? "bolditalic"
      : o.bold
        ? "bold"
        : o.italic
          ? "italic"
          : "normal";
  if (o.fallback) pdf.setFont(FALLBACK_FAMILY, o.bold ? "bold" : "normal");
  else pdf.setFont(o.family, style);
  pdf.setFontSize(o.size * px);
  pdf.setTextColor(o.c[0], o.c[1], o.c[2]);
  // Fit the line to the width the browser measured, so word positions match the
  // laid-out document even where the PDF font's metrics differ slightly.
  const n = [...o.text].length;
  let charSpace = o.spacing * (px / PX);
  if (n > 1) {
    const fit = (o.w * px - pdf.getTextWidth(o.text)) / n;
    charSpace = Math.max(-1.5, Math.min(1.5, fit));
  }
  pdf.text(o.text, x, y, { baseline: "alphabetic", charSpace });
  const width = pdf.getTextWidth(o.text) + charSpace * n;
  pdf.setDrawColor(o.c[0], o.c[1], o.c[2]);
  pdf.setLineWidth(Math.max(0.4, o.size * px * 0.06));
  if (o.underline)
    pdf.line(x, y + o.size * px * 0.12, x + width, y + o.size * px * 0.12);
  if (o.strike)
    pdf.line(x, y - o.size * px * 0.3, x + width, y - o.size * px * 0.3);
}
