// Received email is hostile input. The real boundary is the frame it is shown in (EmailHtmlFrame:
// sandbox without scripts or same-origin) plus the CSP below (no network unless the reader asks).
// The scrub here is the second layer.

import { saveBlob } from "@/lib/documentPdf";

const DROP =
  "script,iframe,frame,frameset,object,embed,applet,base,meta,link,input,button,textarea,select,svg,math,template,portal";
export const SAFE_LINK = /^\s*(?:https?:|mailto:|tel:|\/\/)/i;
export const SAFE_SRC = /^\s*(?:https?:|data:image\/|cid:|\/\/)/i;
const BASE_CSS =
  "body{margin:0;padding:8px;font:14px system-ui,sans-serif;color:#111;background:#fff;overflow-wrap:break-word}img{max-width:100%;height:auto}";

export const hasRemoteContent = (html: string) =>
  /\b(?:src|srcset|background|poster)\s*=\s*["']?\s*(?:https?:)?\/\/|url\(\s*["']?\s*(?:https?:)?\/\//i.test(
    html,
  );

/** The complete document for the frame's srcdoc. Browser only (DOMParser loads and runs nothing). */
export function emailSrcDoc(html: string, loadRemoteImages = false): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const el of doc.querySelectorAll(DROP)) el.remove();
  for (const el of doc.querySelectorAll("form"))
    el.replaceWith(...el.childNodes);
  for (const el of doc.querySelectorAll("*")) {
    for (const { name, value } of [...el.attributes]) {
      if (
        /^on|^(srcdoc|ping|action|formaction|autofocus|xlink:href)$/i.test(
          name,
        ) ||
        (name === "href" && !SAFE_LINK.test(value)) ||
        (/^(src|background|poster)$/.test(name) && !SAFE_SRC.test(value))
      )
        el.removeAttribute(name);
    }
    if (el.matches("a,area")) {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
  }
  const styles = [...doc.head.querySelectorAll("style")]
    .map((s) => s.outerHTML)
    .join("");
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${loadRemoteImages ? " https:" : ""}; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><style>${BASE_CSS}</style>${styles}${doc.body.outerHTML}`;
}

// Attachment previews: a blob: URL runs with the app's own origin, so only types that cannot
// carry script open in a tab. Everything else is saved to disk.
export const isInlinePreviewable = (type: string) =>
  /^(application\/pdf|image\/(png|jpeg|gif|webp))$/i.test(type);

export function openPreview(blob: Blob, name: string) {
  if (!isInlinePreviewable(blob.type)) return saveBlob(blob, name);
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
