// Tools for the shared memory and company knowledge base. Saving and forgetting
// are writes, so they wait for the user's confirmation in every channel.
import { getSupabase } from "@/lib/supabaseClient";
import { hasPermission } from "@/permissions";
import { looksSecret } from "./memory";
import type { AgentQuery } from "./queries";
import { ANY_USER, type AgentAction } from "./types";

const KINDS = [
  "preference",
  "instruction",
  "correction",
  "terminology",
  "process",
  "product",
  "customer",
  "machine",
  "material",
  "quality",
  "policy",
  "note",
];

const OFF = {
  ok: false,
  message: "Memory is switched off by the administrator.",
};
const memoryOn = async (): Promise<boolean> => {
  const { data } = await getSupabase()
    .from("agent_settings")
    .select("memory_enabled")
    .maybeSingle();
  return data?.memory_enabled !== false;
};

const searchKnowledge: AgentQuery<{ query: string }> = {
  name: "searchKnowledge",
  description:
    "Search the company knowledge base (processes, terminology, product, customer, machine, material, quality and policy notes approved by an administrator). Use English keywords.",
  permission: ANY_USER,
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "A few keywords." },
    },
    required: ["query"],
  },
  execute: async ({ query }) => {
    const words = String(query)
      .toLowerCase()
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter((w) => w.length > 1)
      .slice(0, 12);
    if (!words.length) return { ok: false, message: "Search for what?" };
    if (!(await memoryOn())) return OFF;
    const { data, error } = await getSupabase()
      .from("agent_memory")
      .select("id,kind,title,content,updated_at")
      .eq("scope", "company")
      .eq("status", "verified")
      .eq("is_active", true)
      .textSearch("search", words.map((w) => `${w}:*`).join(" | "), {
        config: "simple",
      })
      .limit(8);
    if (error)
      return { ok: false, message: "Could not search the knowledge base." };
    return {
      ok: true,
      message: data?.length
        ? `${data.length} knowledge entr${data.length === 1 ? "y" : "ies"} found.`
        : "The knowledge base has nothing on that.",
      data,
    };
  },
};

const listMyMemory: AgentQuery<Record<string, never>> = {
  name: "listMyMemory",
  description:
    "What you currently remember about this user (their own preferences and notes), with ids.",
  permission: ANY_USER,
  parameters: { type: "object", properties: {}, required: [] },
  execute: async (_p, ctx) => {
    const { data, error } = await getSupabase()
      .from("agent_memory")
      .select("id,kind,title,content,is_active,updated_at")
      .eq("scope", "user")
      .eq("user_id", ctx.currentUser.id)
      .order("updated_at", { ascending: false })
      .limit(50);
    if (error) return { ok: false, message: "Could not read memory." };
    return {
      ok: true,
      message: `${data?.length ?? 0} saved item(s).`,
      data,
    };
  },
};

export const MEMORY_QUERIES = { searchKnowledge, listMyMemory };

const saveMemory: AgentAction = {
  name: "saveMemory",
  description:
    "Remember something for later, ONLY when the user asks you to remember it or corrects you and wants it kept. scope 'user' = this person only; 'company' = company knowledge (a non-administrator's entry waits for approval). To correct an existing entry pass its id as replaceId. Never store passwords, keys, OTPs or figures that change (balances, stock, attendance).",
  permission: ANY_USER,
  riskLevel: "low",
  kind: "write",
  destructive: false,
  parameters: {
    type: "object",
    properties: {
      content: { type: "string", description: "What to remember." },
      title: { type: "string", description: "Short label." },
      scope: { type: "string", description: "user (default) or company" },
      kind: { type: "string", description: KINDS.join(", ") },
      replaceId: {
        type: "string",
        description: "Id of the entry this corrects.",
      },
    },
    required: ["content"],
  },
  validate: (p) => {
    const content = String(p.content ?? "").trim();
    const title = String(p.title ?? "").trim();
    if (!content) throw new Error("There is nothing to remember.");
    if (content.length > 8000) throw new Error("That is too long to remember.");
    if (looksSecret(`${title} ${content}`))
      throw new Error("I don't store passwords, keys or OTPs.");
    const scope = p.scope === "company" ? "company" : "user";
    const kind = KINDS.includes(String(p.kind)) ? String(p.kind) : "note";
    return {
      content,
      title: title.slice(0, 200),
      scope,
      kind,
      replaceId: p.replaceId ? String(p.replaceId) : "",
    };
  },
  execute: async (p, ctx) => {
    if (!(await memoryOn())) return OFF;
    const sb = getSupabase();
    const fromWhatsApp = ctx.channel === "whatsapp";
    if (p.replaceId) {
      const { data, error } = await sb
        .from("agent_memory")
        .update({ content: p.content, ...(p.title ? { title: p.title } : {}) })
        .eq("id", p.replaceId as string)
        .select("id");
      if (error || !data?.length)
        return { ok: false, message: "I could not change that entry." };
      return {
        ok: true,
        message: "Updated. The earlier wording is kept in its history.",
      };
    }
    // company-wide from a chat window is only ever a proposal
    const approved =
      p.scope === "user" ||
      (!fromWhatsApp && hasPermission(ctx.currentUser, "settings.edit"));
    const { error } = await sb.from("agent_memory").insert({
      scope: p.scope,
      user_id: p.scope === "user" ? ctx.currentUser.id : null,
      kind: p.kind,
      title: p.title,
      content: p.content,
      status: approved ? "verified" : "proposed",
      source: fromWhatsApp ? "whatsapp" : "web_agent",
    });
    if (error) return { ok: false, message: "I could not save that." };
    return {
      ok: true,
      message: approved
        ? "Remembered."
        : "Saved as a proposal. An administrator must approve it in Settings → Agent knowledge before it is used.",
    };
  },
};

const forgetMemory: AgentAction = {
  name: "forgetMemory",
  description:
    "Delete one of this user's own remembered items. Get the id from listMyMemory first.",
  permission: ANY_USER,
  riskLevel: "low",
  kind: "write",
  destructive: true,
  parameters: {
    type: "object",
    properties: { id: { type: "string", description: "Memory id." } },
    required: ["id"],
  },
  validate: (p) => {
    const id = String(p.id ?? "").trim();
    if (!id) throw new Error("Which item?");
    return { id };
  },
  execute: async (p, ctx) => {
    const { data, error } = await getSupabase()
      .from("agent_memory")
      .delete()
      .eq("id", p.id as string)
      .eq("scope", "user")
      .eq("user_id", ctx.currentUser.id)
      .select("id");
    if (error || !data?.length)
      return { ok: false, message: "I could not find that item of yours." };
    return { ok: true, message: "Forgotten." };
  },
};

export const MEMORY_ACTIONS = { saveMemory, forgetMemory };
