// Run: npx tsx src/lib/ewayBill.test.ts
import { buildEwayDoc, isValidEwayNo, normalizeEwayNo } from "./ewayBill";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) {
    fail++;
    console.error(
      `FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`,
    );
  } else console.log(`ok   ${name}`);
};

eq(
  "normalize strips spaces/dashes",
  normalizeEwayNo("2713 4567-8901"),
  "271345678901",
);
eq("12 digits valid", isValidEwayNo("271345678901"), true);
eq("11 digits invalid", isValidEwayNo("27134567890"), false);
eq("letters invalid", isValidEwayNo("27134567890A"), false);

const orig = {
  ref: "data:application/pdf;base64,AAA",
  type: "pdf" as const,
  name: "old.pdf",
  ewayBillNo: "271345678901",
  validUpto: "2026-12-31",
  notes: "n1",
};
const file = {
  ref: "data:application/pdf;base64,BBB",
  type: "pdf" as const,
  name: "new.pdf",
};

const replaced = buildEwayDoc(orig, file, {});
eq(
  "replace file keeps the government number",
  replaced.ewayBillNo,
  "271345678901",
);
eq(
  "replace file keeps validity + notes",
  [replaced.validUpto, replaced.notes],
  ["2026-12-31", "n1"],
);
eq(
  "replace file swaps the document",
  [replaced.ref, replaced.name],
  [file.ref, "new.pdf"],
);

const edited = buildEwayDoc(orig, undefined, {
  notes: " changed ",
  validUpto: "",
});
eq(
  "edit info keeps the file",
  [edited.ref, edited.name],
  [orig.ref, "old.pdf"],
);
eq(
  "edit info updates only named fields",
  [edited.ewayBillNo, edited.notes, edited.validUpto],
  ["271345678901", "changed", undefined],
);

const cleared = buildEwayDoc(orig, undefined, { ewayBillNo: "" });
eq("explicitly blanking the number clears it", cleared.ewayBillNo, undefined);

const fresh = buildEwayDoc(undefined, file, { ewayBillNo: "2713 4567 8901" });
eq("attach new stores normalised number", fresh.ewayBillNo, "271345678901");
let threw = false;
try {
  buildEwayDoc(undefined, undefined, {});
} catch {
  threw = true;
}
eq("no file and no existing doc is rejected", threw, true);

if (fail) process.exit(1);
console.log("all passed");
