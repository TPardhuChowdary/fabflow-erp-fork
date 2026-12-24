// Keeps a long conversation affordable without an extra model call: the last
// two questions stay word for word; older tool results and attachments shrink,
// and the oldest whole exchanges drop off.
import type { LlmContentBlock, LlmMessage } from "./llm/client";

const TRIMMED = 300;

const startsExchange = (m: LlmMessage) =>
  m.role === "user" && m.content.some((c) => c.type === "text");

function shrink(c: LlmContentBlock): LlmContentBlock {
  if (c.type === "tool_result" && c.content.length > TRIMMED)
    return {
      ...c,
      content: `${c.content.slice(0, TRIMMED)}… [older result trimmed; call the tool again for current figures]`,
    };
  if (c.type === "image" || c.type === "document")
    return { type: "text", text: `[earlier attachment: ${c.fileName}]` };
  return c;
}

export function compactHistory(
  history: LlmMessage[],
  keep = 2,
  maxMessages = 30,
): LlmMessage[] {
  const starts = history.flatMap((m, i) => (startsExchange(m) ? [i] : []));
  const cut = starts.length > keep ? starts[starts.length - keep] : 0;
  let out = history.map((m, i) =>
    i >= cut ? m : { ...m, content: m.content.map(shrink) },
  );
  // only ever cut at the start of an exchange, so a tool call keeps its result
  while (out.length > maxMessages) {
    const next = out.findIndex((m, i) => i > 0 && startsExchange(m));
    if (next < 0) break;
    out = out.slice(next);
  }
  return out;
}
