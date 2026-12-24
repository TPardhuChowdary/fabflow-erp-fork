// Run: npx tsx src/lib/emailHtml.test.ts
// Pure guards of the received-email viewer. The DOM scrub and the sandbox are checked in a browser.
import {
  SAFE_LINK,
  SAFE_SRC,
  hasRemoteContent,
  isInlinePreviewable,
} from "./emailHtml";

let fail = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};

for (const u of [
  "javascript:alert(1)",
  " JaVaScRiPt:alert(1)",
  "java\nscript:alert(1)",
  "data:text/html,<script>",
  "vbscript:x",
  "/settings",
  "#/settings",
])
  check(`link refused: ${JSON.stringify(u)}`, !SAFE_LINK.test(u));
for (const u of ["https://example.com", "mailto:a@b.in", "tel:+91", "//x.com"])
  check(`link kept: ${u}`, SAFE_LINK.test(u));
check("svg/html data image refused", !SAFE_SRC.test("data:text/html,x"));
check("inline data image kept", SAFE_SRC.test("data:image/png;base64,AA"));
check("tracking pixel detected", hasRemoteContent('<img src="https://t/p">'));
check(
  "css tracker detected",
  hasRemoteContent("<div style=\"a:url('//t/p')\">"),
);
check(
  "plain link is not remote content",
  !hasRemoteContent('<a href="https://x">'),
);
for (const t of ["application/pdf", "image/png", "image/jpeg"])
  check(`previews ${t}`, isInlinePreviewable(t));
for (const t of ["text/html", "image/svg+xml", "application/xhtml+xml", ""])
  check(`downloads, never opens: ${t || "(no type)"}`, !isInlinePreviewable(t));
process.exit(fail ? 1 : 0);
