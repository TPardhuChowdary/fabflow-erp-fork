// Keeps a long conversation affordable without an extra model call: the last
// two questions stay word for word; older tool results and attachments shrink,
// and the oldest whole exchanges become a short recap of what was said.
import type { LlmContentBlock, LlmMessage } from "./llm/client";

const TRIMMED = 300;

const startsExchange = (m: LlmMessage) =>
  m.role === "user" && m.content.some((c) => c.type === "text");

export const RECAP =
  "[Earlier in this conversation, shortened. Figures may be out of date: read them again with tools.]";
const RECAP_LIMIT = 4000;
const RECAP_LINE = 240;

const isRecap = (m: LlmMessage | undefined) =>
  m?.content[0]?.type === "text" && m.content[0].text.startsWith(RECAP);

/** What one dropped message said, as lines of the recap. */
function said(m: LlmMessage): string[] {
  const who = m.role === "user" ? "User" : "You";
  return m.content.flatMap((c) =>
    c.type === "text" && c.text.trim()
      ? [`${who}: ${c.text.replace(/\s+/g, " ").slice(0, RECAP_LINE)}`]
      : [],
  );
}

/** The newest lines that fit. */
function recap(lines: string[]): LlmMessage {
  let size = 0;
  let from = lines.length;
  while (from > 0 && size + lines[from - 1].length < RECAP_LIMIT)
    size += lines[--from].length + 1;
  return {
    role: "user",
    content: [{ type: "text", text: [RECAP, ...lines.slice(from)].join("\n") }],
  };
}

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
  const earlier = isRecap(history[0]) ? history[0] : undefined;
  const rest = earlier ? history.slice(1) : history;
  const starts = rest.flatMap((m, i) => (startsExchange(m) ? [i] : []));
  const cut = starts.length > keep ? starts[starts.length - keep] : 0;
  let out = rest.map((m, i) =>
    i >= cut ? m : { ...m, content: m.content.map(shrink) },
  );
  const dropped: LlmMessage[] = [];
  // only ever cut at the start of an exchange, so a tool call keeps its result;
  // one place is kept for the recap
  while (out.length > maxMessages - 1) {
    const next = out.findIndex((m, i) => i > 0 && startsExchange(m));
    if (next < 0) break;
    dropped.push(...out.slice(0, next));
    out = out.slice(next);
  }
  if (!dropped.length) return earlier ? [earlier, ...out] : out;
  const before =
    earlier?.content[0].type === "text"
      ? earlier.content[0].text.split("\n").slice(1)
      : [];
  return [recap([...before, ...dropped.flatMap(said)]), ...out];
}
