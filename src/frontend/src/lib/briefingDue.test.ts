import assert from "node:assert/strict";
import { briefingDue } from "./briefingDue";

const s = { briefingTime: "09:00", workDays: [1, 2, 3, 4, 5, 6] };
const at = (iso: string) => new Date(`${iso}+05:30`);
assert.equal(briefingDue(at("2026-12-28T08:59:00"), s, null), false);
assert.equal(briefingDue(at("2026-12-28T09:00:00"), s, "2026-12-27"), true);
assert.equal(briefingDue(at("2026-12-28T17:00:00"), s, "2026-12-28"), false);
assert.equal(briefingDue(at("2026-12-27T12:00:00"), s, null), false); // Sunday
assert.equal(
  briefingDue(at("2026-12-28T00:10:00"), { ...s, briefingTime: "00:00" }, null),
  true,
);
console.log("briefingDue ok");
