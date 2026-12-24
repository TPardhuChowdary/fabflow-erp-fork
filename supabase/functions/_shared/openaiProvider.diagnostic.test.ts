// Runnable check for the failure diagnostics in openaiProvider.ts (no network, no real key).
//   deno test --no-config --no-lock supabase/functions/_shared/openaiProvider.diagnostic.test.ts
import assert from "node:assert/strict";
import { OpenAIProvider } from "./openaiProvider.ts";

const KEY = "sk-test-SECRET-KEY-123";
const SYSTEM = "SYSTEM-PROMPT-SECRET-TEXT";
const USER_TEXT = "USER-MESSAGE-CUSTOMER-ACME-INVOICE-9999";
const TOOL_OUT = "TOOL-RESULT-CONFIDENTIAL-PAYROLL";
const req = {
  system: SYSTEM,
  messages: [
    { role: "user" as const, content: [{ type: "text" as const, text: USER_TEXT }] },
    { role: "assistant" as const, content: [{ type: "tool_use" as const, id: "c1", name: "findProject", input: { q: "x" } }] },
    { role: "user" as const, content: [{ type: "tool_result" as const, tool_use_id: "c1", content: TOOL_OUT }] },
  ],
  tools: [{ name: "findProject", description: "d", input_schema: { type: "object", properties: {} } }],
};

async function run(respond: () => Promise<Response>) {
  const lines: string[] = [];
  const origErr = console.error;
  const origFetch = globalThis.fetch;
  console.error = (...a: unknown[]) => lines.push(a.join(" "));
  globalThis.fetch = (() => respond()) as typeof fetch;
  let thrown: (Error & { correlationId?: string }) | null = null;
  try {
    await new OpenAIProvider(KEY, "test-model").complete(req);
  } catch (e) {
    thrown = e as Error & { correlationId?: string };
  } finally {
    console.error = origErr;
    globalThis.fetch = origFetch;
  }
  return { lines, thrown };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, statusText: "", headers: { "content-type": "application/json", ...headers } });

Deno.test("403 JSON 'Request blocked': status, request id and error fields are logged; the message text is not", async () => {
  const { lines, thrown } = await run(async () =>
    json(403, { error: { message: "Request blocked", type: "invalid_request_error", code: "blocked", param: null } },
      { "x-request-id": "req_abc123", "cf-ray": "8a1b2c3d-FRA" }));
  assert.equal(lines.length, 1);
  const l = lines[0];
  assert.match(l, /category=auth_error/);
  assert.match(l, /status=403/);
  assert.match(l, /requestId=req_abc123/);
  assert.match(l, /cfRay=8a1b2c3d-FRA/);
  assert.match(l, /contentType=application\/json/);
  assert.match(l, /bodyParsed=true/);
  assert.match(l, /errType=invalid_request_error errCode=blocked errParam=n\/a errMsgLen=15/);
  assert.match(l, /messages=3 tools=1/);
  assert.match(l, /reqBytes=\d+/);
  assert.ok(!l.includes("Request blocked"), "vendor message text must not be logged");
  assert.equal(thrown?.message, "LLM API error: Request blocked"); // unchanged for the user
  assert.ok(thrown?.correlationId && l.includes(`correlationId=${thrown.correlationId}`));
});

Deno.test("HTML block page: not parsed, content type and ray id logged", async () => {
  const { lines, thrown } = await run(async () =>
    new Response("<html>Sorry, you have been blocked</html>", { status: 403, headers: { "content-type": "text/html; charset=UTF-8", "cf-ray": "77aa-LHR" } }));
  const l = lines[0];
  assert.match(l, /status=403/);
  assert.match(l, /bodyParsed=false/);
  assert.match(l, /contentType=text\/html/);
  assert.match(l, /cfRay=77aa-LHR/);
  assert.match(l, /errType=n\/a errCode=n\/a/);
  assert.ok(!l.includes("Sorry"));
  assert.ok(thrown?.correlationId);
});

Deno.test("no secret, header value or conversation text ever reaches the log line", async () => {
  const { lines } = await run(async () =>
    json(400, { error: { message: `bad ${USER_TEXT} ${TOOL_OUT}`, type: "invalid_request_error", code: "x" } }, { authorization: `Bearer ${KEY}`, "x-request-id": "r1" }));
  const all = lines.join("\n");
  for (const secret of [KEY, SYSTEM, USER_TEXT, TOOL_OUT, "Bearer"]) assert.ok(!all.includes(secret), `leaked: ${secret}`);
});

Deno.test("hostile header/param values are sanitized and truncated", async () => {
  const { lines } = await run(async () =>
    json(400, { error: { message: "m", type: "t t\nFORGED line=1", code: "c".repeat(500), param: "input[3].content" } }, { "x-request-id": "a b=c;d" }));
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes("\n"));
  assert.match(lines[0], /requestId=a_b_c_d/);
  assert.match(lines[0], /errType=t_t_FORGED_line_1/);
  assert.match(lines[0], /errParam=input\[3\]\.content/);
  assert.ok(lines[0].match(/errCode=(c+)/)![1].length === 64);
});

Deno.test("network error and timeout keep their messages and carry a correlation id", async () => {
  const net = await run(async () => { throw new TypeError("connection reset"); });
  assert.match(net.lines[0], /category=network_error status=n\/a/);
  assert.equal(net.thrown?.message, "Could not reach the LLM API: connection reset");
  assert.ok(net.thrown?.correlationId);
  const to = await run(async () => { const e = new Error("x"); e.name = "AbortError"; throw e; });
  assert.match(to.lines[0], /category=timeout/);
  assert.equal(to.thrown?.message, "The LLM API did not respond in time.");
});

Deno.test("provider-reported failure on HTTP 200 is categorised and carries a reference", async () => {
  const { lines, thrown } = await run(async () => json(200, { status: "failed", error: { message: "boom", type: "server_error", code: "e1" } }, { "x-request-id": "r9" }));
  assert.match(lines[0], /category=provider_reported_failure status=200/);
  assert.match(lines[0], /errType=server_error errCode=e1/);
  assert.equal(thrown?.message, "LLM API error: boom");
});

Deno.test("success logs nothing", async () => {
  const { lines, thrown } = await run(async () => json(200, { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "hi" }] }] }));
  assert.equal(lines.length, 0);
  assert.equal(thrown, null);
});
