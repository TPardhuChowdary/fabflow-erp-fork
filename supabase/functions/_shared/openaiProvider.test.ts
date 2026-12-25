// Run: deno test --allow-env supabase/functions/_shared/openaiProvider.test.ts
import { OpenAIProvider } from "./openaiProvider.ts";

const eq = (a: unknown, b: unknown) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const final = {
  status: "completed",
  output: [{ type: "message", content: [{ type: "output_text", text: "Hello there" }] }],
  usage: { input_tokens: 5, output_tokens: 2 },
};
const sse = [
  { type: "response.created" },
  { type: "response.output_text.delta", delta: "Hello " },
  { type: "response.output_text.delta", delta: "there" },
  { type: "response.completed", response: final },
].map((e) => `event: ${e.type}\r\ndata: ${JSON.stringify(e)}\r\n\r\n`).join("");

/** Sends the reply in tiny pieces, so events are split across chunks. */
function upstream(text: string) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7));
      c.close();
    },
  });
}
const req = { system: "s", messages: [], tools: [] };

Deno.test("streamed reply: pieces arrive and the result matches the whole reply", async () => {
  const real = globalThis.fetch;
  let sent: Record<string, unknown> = {};
  try {
    globalThis.fetch = (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return Promise.resolve(new Response(upstream(sse), { headers: { "Content-Type": "text/event-stream" } }));
    };
    const pieces: string[] = [];
    const out = await new OpenAIProvider("k").complete(req, (d) => pieces.push(d));
    eq(sent.stream, true);
    eq(pieces, ["Hello ", "there"]);
    eq(out.content, [{ type: "text", text: "Hello there" }]);
    eq(out.usage, { inputTokens: 5, cachedTokens: 0, outputTokens: 2 });

    globalThis.fetch = (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return Promise.resolve(Response.json(final));
    };
    const whole = await new OpenAIProvider("k").complete(req);
    eq("stream" in sent, false);
    eq(whole.content, out.content);

    for (const bad of ["", 'data: {"type":"error","message":"boom"}\n\n']) {
      globalThis.fetch = () => Promise.resolve(new Response(upstream(bad)));
      let failed = false;
      await new OpenAIProvider("k").complete(req, () => {}).catch(() => (failed = true));
      eq(failed, true);
    }
  } finally {
    globalThis.fetch = real;
  }
});
