// Run: npx tsx src/agent/memory.test.ts
import assert from "node:assert/strict";
import { fingerprint } from "@/lib/share/documentRecords";
import { compactHistory } from "./history";
import type { LlmMessage } from "./llm/client";
import { formatRecall, looksSecret, redactSecrets } from "./memory";

// secrets never reach memory or the turn log
assert.equal(
  redactSecrets("my password is Abc@123"),
  "my password is [removed]",
);
assert.ok(looksSecret("OTP: 482913"));
assert.ok(looksSecret("key sk-abcdefghij0123456789"));
assert.ok(!looksSecret("MIC pays in 45 days; powder shade RAL 7022"));

// older tool results shrink, whole exchanges drop, a call keeps its result
const exchange = (n: number): LlmMessage[] => [
  { role: "user", content: [{ type: "text", text: `q${n}` }] },
  {
    role: "assistant",
    content: [{ type: "tool_use", id: `t${n}`, name: "x", input: {} }],
  },
  {
    role: "user",
    content: [
      { type: "tool_result", tool_use_id: `t${n}`, content: "r".repeat(900) },
    ],
  },
  { role: "assistant", content: [{ type: "text", text: `a${n}` }] },
];
const long = Array.from({ length: 10 }, (_, i) => exchange(i)).flat();
const small = compactHistory(long);
assert.ok(small.length <= 30);
assert.equal(small[0].role, "user");
assert.equal(small[0].content[0].type, "text");
const size = (m: LlmMessage) => JSON.stringify(m).length;
assert.ok(size(small[2]) < 500, "old result trimmed");
assert.equal(size(small.at(-2) as LlmMessage), size(long.at(-2) as LlmMessage));

assert.equal(formatRecall(null), "");
assert.equal(formatRecall({ personal: [], company: [], recent: [] }), "");

// the same page has the same fingerprint; a printed change gives another
(async () => {
  const a = await fingerprint({ no: "1", total: 5, status: "Sent" });
  assert.equal(a, await fingerprint({ total: 5, no: "1", notes: "" }));
  assert.notEqual(a, await fingerprint({ no: "1", total: 6 }));
  console.log("memory tests passed");
})();
