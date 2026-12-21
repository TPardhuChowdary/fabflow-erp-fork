// Pure page-break planner for the HTML -> PDF engine. Breaks fall only between
// "atomic" boxes (table rows, text lines, images): a box that would straddle a
// page edge is pushed whole onto the next page. A box taller than a page is
// split hard, because nothing better is possible. Table headers (<thead>)
// repeat on every page a table continues onto, as the browser does when printing.

export interface Span {
  top: number;
  bottom: number;
}

/** A table's <thead> that should repeat while the table continues. */
export interface Header {
  tableTop: number;
  tableBottom: number;
  height: number;
}

export interface Page {
  top: number;
  bottom: number;
  /** indices into the `headers` argument that repeat at the top of this page */
  repeat: number[];
  /** total height (px) taken by the repeated headers */
  offset: number;
}

const EPS = 0.5;
const MAX_PAGES = 1000;

export function planPages(
  totalHeight: number,
  bandHeight: number,
  atomics: Span[],
  headers: Header[] = [],
): Page[] {
  const pages: Page[] = [];
  let top = 0;
  while (top < totalHeight - EPS && pages.length < MAX_PAGES) {
    const repeat: number[] = [];
    let offset = 0;
    headers.forEach((h, i) => {
      if (h.tableTop < top - EPS && h.tableBottom > top + EPS) {
        repeat.push(i);
        offset += h.height;
      }
    });
    const band = Math.max(bandHeight - offset, bandHeight / 4);
    const limit = top + band;
    if (totalHeight <= limit + EPS) {
      pages.push({ top, bottom: totalHeight, repeat, offset });
      break;
    }
    let cut = limit;
    for (let guard = 0; guard < 10_000; guard++) {
      // A box straddles `cut` when it starts above it and ends below it. Boxes
      // taller than one page can't be kept whole, so they're ignored here.
      let moved = false;
      for (const a of atomics) {
        if (a.bottom - a.top >= band) continue;
        if (a.top < cut - EPS && a.bottom > cut + EPS && a.top > top + EPS) {
          cut = a.top;
          moved = true;
        }
      }
      if (!moved) break;
    }
    if (cut <= top + EPS) cut = limit; // nothing fits: hard split
    pages.push({ top, bottom: cut, repeat, offset });
    top = cut;
  }
  if (pages.length === 0)
    pages.push({
      top: 0,
      bottom: Math.max(totalHeight, 1),
      repeat: [],
      offset: 0,
    });
  return pages;
}
