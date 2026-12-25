// node_modules/.bin/tsx src/agent/dataSets.test.ts
// Reads the agent's source: every tool must list the data it reads, and no
// "read" tool may save anything unnoticed. Then the reload and long-chat rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import {
  GROUPS,
  TOOL_DATA,
  dataSource,
  missingDataSets,
  refreshFor,
} from "./dataSets";
import { RECAP, compactHistory } from "./history";
import type { LlmMessage } from "./llm/client";
import { TOOL_CATALOG } from "./llm/tools";
import { READ_ONLY_TOOLS } from "./serverEngine";

const source = (file: string) =>
  ts.createSourceFile(
    file,
    readFileSync(new URL(`../${file}`, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
const each = (node: ts.Node, visit: (n: ts.Node) => void) => {
  visit(node);
  ts.forEachChild(node, (child) => each(child, visit));
};

// store slice -> the data sets that fill it, from the FromServer setters
const filledBy: Record<string, string[]> = {};
for (const file of ["store.ts", "qms/store/useQmsStore.ts"])
  each(source(file), (n) => {
    if (!ts.isPropertyAssignment(n)) return;
    const set = n.name.getText().match(/^set([A-Za-z]+)FromServer$/)?.[1];
    if (!set) return;
    each(n.initializer, (x) => {
      if (!ts.isPropertyAssignment(x) && !ts.isShorthandPropertyAssignment(x))
        return;
      const key = x.name.getText();
      const holder = x.parent.parent;
      if (key.endsWith("Hydration")) return;
      if (
        ts.isReturnStatement(holder) ||
        ts.isCallExpression(holder) ||
        ts.isParenthesizedExpression(holder)
      )
        filledBy[key] = [...new Set([...(filledBy[key] ?? []), set])];
    });
  });

// what a store write reads before it saves
const writeReads: Record<string, string[]> = {};
each(source("store.ts"), (n) => {
  if (!ts.isPropertyAssignment(n) || !ts.isArrowFunction(n.initializer)) return;
  const name = n.name.getText();
  if (/FromServer$|HydrationStatus$/.test(name)) return;
  each(n.initializer, (x) => {
    if (
      ts.isPropertyAccessExpression(x) &&
      /^(s|state|get\(\))$/.test(x.expression.getText()) &&
      filledBy[x.name.text]
    )
      writeReads[name] = [...(writeReads[name] ?? []), x.name.text];
  });
});

const declared = new Map<string, ts.Node>();
const tools = new Map<string, ts.Node>();
for (const file of [
  "queries",
  "actions",
  "programmeQueries",
  "businessQueries",
  "memoryTools",
  "operationsTools",
]) {
  const src = source(`agent/${file}.ts`);
  for (const st of src.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) declared.set(st.name.text, st);
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations)
        if (ts.isIdentifier(d.name)) declared.set(d.name.text, d);
  }
  each(src, (n) => {
    if (!ts.isObjectLiteralExpression(n)) return;
    const prop = (k: string) =>
      n.properties.find(
        (p): p is ts.PropertyAssignment => p.name?.getText() === k,
      );
    const name = prop("name")?.initializer;
    if (
      name &&
      ts.isStringLiteral(name) &&
      n.properties.some((p) => p.name?.getText() === "execute")
    )
      tools.set(name.text, n);
  });
}

/** Walks a tool and every helper it refers to. */
function reach(start: ts.Node, visit: (n: ts.Node) => void) {
  const seen = new Set<string>();
  const walk = (n: ts.Node) =>
    each(n, (x) => {
      visit(x);
      const isMember =
        ts.isPropertyAccessExpression(x.parent) && x.parent.name === x;
      if (
        ts.isIdentifier(x) &&
        !isMember &&
        declared.has(x.text) &&
        !seen.has(x.text)
      ) {
        seen.add(x.text);
        walk(declared.get(x.text) as ts.Node);
      }
    });
  walk(start);
}

const holdsState = (e: ts.Expression) => {
  const text = e.getText().replace(/\s+/g, "");
  return (
    /^use(Qms)?Store\.getState\(\)$/.test(text) ||
    [
      "s",
      "st",
      "state",
      "qs",
      "qmsStore",
      "stages",
      "all",
      "employees",
      "matches",
      "store",
    ].includes(text)
  );
};
const groupOf = (set: string) =>
  Object.entries(GROUPS).find(([, parts]) => parts.includes(set))?.[0] ??
  (set === "ProjectMachinery" || set === "ProjectDies" ? "Projects" : set);
// these re-read the invoices themselves and check none is missing
const readsOwnInvoices = new Set([
  "getFinancialSummary",
  "listInvoicesByStatus",
  "getProjectProfitability",
]);

const gaps: string[] = [];
for (const [tool, node] of tools) {
  const keys = new Set<string>();
  reach(node, (x) => {
    if (ts.isPropertyAccessExpression(x) && holdsState(x.expression)) {
      if (filledBy[x.name.text]) keys.add(x.name.text);
      for (const k of writeReads[x.name.text] ?? []) keys.add(k);
    }
  });
  for (const set of [...keys].flatMap((k) => filledBy[k]).map(groupOf)) {
    if (set === "Invoices" && readsOwnInvoices.has(tool)) continue;
    if (!TOOL_DATA[tool]?.includes(set)) gaps.push(`${tool} reads ${set}`);
  }
}
assert.ok(tools.size > 90, "the tools were found");
assert.deepEqual([...new Set(gaps)], [], "every tool lists the data it reads");
assert.deepEqual(
  missingDataSets(),
  [],
  "every data set has a loader and a setter",
);

// a read tool may only save something if it is listed here, with the reason
const MAY_SAVE = new Set([
  "draftEmailReply", // keeps an unsent draft; sending needs confirmation
  "draftNewEmail", // the same
  "exportLedger", // writes the export file the user asked for
]);
const SAVES =
  /^(add|update|delete|insert|upsert|record|remove|save|create|mark|acknowledge|resolve|send|link|assign|approve|complete|transfer|invoke|upload)/;
const savers: string[] = [];
for (const [tool, node] of tools) {
  if (TOOL_CATALOG[tool]?.kind !== "read" || MAY_SAVE.has(tool)) continue;
  reach(node, (x) => {
    if (!ts.isCallExpression(x)) return;
    const c = x.expression;
    const callee = ts.isPropertyAccessExpression(c)
      ? c.name.text
      : ts.isIdentifier(c)
        ? c.text
        : "";
    const lookup =
      /^(resolve(Range|DateRange|SendingMailbox|AttachmentRefs)?|add(Days)?)$/;
    if (SAVES.test(callee) && !lookup.test(callee))
      savers.push(`${tool}: ${callee}`);
  });
}
assert.deepEqual(savers, [], "read tools save nothing");
for (const t of [
  "recordEmailAlert",
  "acknowledgeEmailAlert",
  "resolveEmailAlert",
])
  assert.equal(TOOL_CATALOG[t].kind, "write", `${t} needs confirmation`);
for (const t of READ_ONLY_TOOLS)
  if (t !== "sendDocument")
    assert.equal(TOOL_CATALOG[t]?.kind, "read", `WhatsApp: ${t}`);

// ---- long conversations
const exchange = (n: number): LlmMessage[] => [
  {
    role: "user",
    content: [
      { type: "text", text: n ? `q${n}` : "Always show amounts in lakhs" },
    ],
  },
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
const paired = (messages: LlmMessage[]) => {
  const called = new Set<string>();
  for (const m of messages)
    for (const c of m.content) {
      if (c.type === "tool_use") called.add(c.id);
      if (c.type === "tool_result")
        assert.ok(called.has(c.tool_use_id), "a result without its call");
    }
};
let chat: LlmMessage[] = [];
for (let n = 0; n < 100; n++) {
  chat = [...compactHistory(chat), ...exchange(n)];
  assert.ok(chat.length <= 34, `turn ${n}: ${chat.length} messages`);
  paired(chat);
}
const [first] = chat;
assert.ok(
  first.content[0].type === "text" && first.content[0].text.startsWith(RECAP),
);
assert.equal(
  chat.filter(
    (m) => m.content[0].type === "text" && m.content[0].text.startsWith(RECAP),
  ).length,
  1,
);
assert.match(JSON.stringify(first), /q80/);
assert.ok(JSON.stringify(first).length < 4600, "the recap stays small");
// within the limit the early instruction is still in the recap
let short: LlmMessage[] = [];
for (let n = 0; n < 20; n++) short = [...compactHistory(short), ...exchange(n)];
assert.match(JSON.stringify(short[0]), /amounts in lakhs/);

// ---- reloading
(async () => {
  const calls: string[] = [];
  let broken = "";
  dataSource.live = () => true;
  dataSource.load = async (name) => {
    calls.push(name);
    return name !== broken;
  };
  const turn = new Map<string, Promise<boolean>>();
  assert.equal(await refreshFor("searchInvoices", {}, turn), null);
  assert.equal(await refreshFor("getInvoiceStatus", {}, turn), null);
  assert.deepEqual(calls, ["Invoices"], "one load per turn");
  await refreshFor("searchInvoices", {});
  assert.equal(calls.length, 2, "without the turn's cache it loads again");
  broken = "Customers";
  assert.equal(await refreshFor("searchCustomers", {}, turn), "Customers");
  broken = "";
  assert.equal(
    await refreshFor("searchCustomers", {}, turn),
    null,
    "a failed load is retried",
  );
  calls.length = 0;
  await refreshFor("sendDocument", { documentType: "invoice" });
  assert.deepEqual(calls, [
    "Invoices",
    "Customers",
    "CompanySettings",
    "Projects",
  ]);
  console.log(`data set tests passed (${tools.size} tools)`);
})();
