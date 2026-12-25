// What the agent knows beyond live records: the company knowledge base and the
// signed-in person's own memory. Row policies decide what each person may do.
import { dropWaiting } from "@/agent/conversation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import { looksSecret } from "../agent/memory";
import { formatIST } from "../lib/businessDate";
import { fileText, splitText } from "../lib/knowledgeFile";
import { check } from "../lib/programmeApi";
import { getSupabase } from "../lib/supabaseClient";
import { hasPermission } from "../permissions";
import { run } from "./RecordNotes";

const KINDS = [
  "process",
  "terminology",
  "product",
  "customer",
  "machine",
  "material",
  "quality",
  "policy",
  "instruction",
  "correction",
  "preference",
  "note",
];

type Entry = {
  id: string;
  scope: "user" | "company";
  kind: string;
  title: string;
  content: string;
  status: "proposed" | "verified";
  source: string;
  is_active: boolean;
  revision: number;
  updated_at: string;
};
type Revision = {
  revision: number;
  content: string;
  changed_at: string;
};
const blank = { id: "", title: "", kind: "process", content: "" };

export function AgentKnowledgeCard() {
  const { currentUser } = useAuth();
  const editor = hasPermission(currentUser, "settings.edit");
  const [tab, setTab] = useState<"company" | "user">("company");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [form, setForm] = useState(blank);
  const [history, setHistory] = useState<{ id: string; rows: Revision[] }>();
  const [busy, setBusy] = useState(false);

  const reload = useCallback(
    () =>
      run(async () => {
        setEntries(
          check(
            await getSupabase()
              .from("agent_memory")
              .select(
                "id,scope,kind,title,content,status,source,is_active,revision,updated_at",
              )
              .order("updated_at", { ascending: false })
              .limit(500),
          ) as Entry[],
        );
      }),
    [],
  );
  useEffect(() => {
    void reload();
  }, [reload]);

  const change = async (
    job: () => PromiseLike<{
      data: unknown[] | null;
      error: { message: string } | null;
    }>,
    done: string,
  ) => {
    setBusy(true);
    const ok = await run(async () => {
      if (!check(await job())?.length) throw new Error("Nothing was changed.");
    }, done);
    setBusy(false);
    if (ok) await reload();
    return ok;
  };
  const table = () => getSupabase().from("agent_memory");
  const mine = tab === "user";

  const insert = (title: string, content: string, kind: string) =>
    table()
      .insert({
        scope: tab,
        user_id: mine ? currentUser?.id : null,
        kind,
        title,
        content,
        status: mine || editor ? "verified" : "proposed",
      })
      .select("id");

  const save = async () => {
    if (looksSecret(`${form.title} ${form.content}`)) {
      await run(async () => {
        throw new Error("Passwords, keys and OTPs are not stored.");
      });
      return;
    }
    const content = form.content.trim();
    const ok = await change(
      () =>
        form.id
          ? table()
              .update({ title: form.title.trim(), kind: form.kind, content })
              .eq("id", form.id)
              .select("id")
          : insert(form.title.trim(), content, form.kind),
      "Saved",
    );
    if (ok) setForm(blank);
  };

  const importFile = async (file: File) => {
    setBusy(true);
    await run(async () => {
      const parts = splitText(await fileText(file)).slice(0, 20);
      if (!parts.length) throw new Error("No text was found in that file.");
      for (const [i, part] of parts.entries()) {
        const title =
          parts.length > 1
            ? `${file.name} (${i + 1}/${parts.length})`
            : file.name;
        check(await insert(title.slice(0, 200), part, "process"));
      }
    }, "File added");
    setBusy(false);
    await reload();
  };

  const shown = entries.filter((e) => e.scope === tab);
  const canManage = mine || editor;

  return (
    <Card data-ocid="agent.knowledge">
      <CardHeader>
        <CardTitle className="text-base">Agent knowledge and memory</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Company knowledge is used by the agent for everyone once approved.
          Your memory is used only for you. Live figures always come from the
          records, not from here.
        </p>
        <div className="flex flex-wrap gap-2">
          {(["company", "user"] as const).map((t) => (
            <Button
              key={t}
              size="sm"
              variant={tab === t ? "default" : "outline"}
              onClick={() => {
                setTab(t);
                setForm(blank);
              }}
              data-ocid={`agent.knowledge.tab.${t}`}
            >
              {t === "company" ? "Company knowledge" : "My memory"}
            </Button>
          ))}
        </div>

        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {shown.length === 0 && (
            <li className="text-muted-foreground">Nothing saved yet.</li>
          )}
          {shown.map((e) => (
            <li key={e.id} className="rounded-md border border-border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium break-words">
                  {e.title || e.kind}
                </span>
                <Badge variant="outline">{e.kind}</Badge>
                {e.status === "proposed" && (
                  <Badge variant="secondary">waiting for approval</Badge>
                )}
                {!e.is_active && <Badge variant="secondary">off</Badge>}
                <span className="text-xs text-muted-foreground">
                  {e.source} · v{e.revision} · {formatIST(e.updated_at)}
                </span>
              </div>
              <p className="line-clamp-3 whitespace-pre-line break-words">
                {e.content}
              </p>
              {canManage && (
                <div className="flex flex-wrap gap-1">
                  {e.status === "proposed" && editor && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        change(
                          () =>
                            table()
                              .update({ status: "verified" })
                              .eq("id", e.id)
                              .select("id"),
                          "Approved",
                        )
                      }
                    >
                      Approve
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setForm({
                        id: e.id,
                        title: e.title,
                        kind: e.kind,
                        content: e.content,
                      })
                    }
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      change(
                        () =>
                          table()
                            .update({ is_active: !e.is_active })
                            .eq("id", e.id)
                            .select("id"),
                        "Saved",
                      )
                    }
                  >
                    {e.is_active ? "Turn off" : "Turn on"}
                  </Button>
                  {e.revision > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        run(async () => {
                          setHistory({
                            id: e.id,
                            rows: check(
                              await getSupabase()
                                .from("agent_memory_revisions")
                                .select("revision,content,changed_at")
                                .eq("memory_id", e.id)
                                .order("revision", { ascending: false }),
                            ) as Revision[],
                          });
                        })
                      }
                    >
                      History
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      window.confirm("Delete this entry and its history?") &&
                      change(
                        () => table().delete().eq("id", e.id).select("id"),
                        "Deleted",
                      )
                    }
                  >
                    Delete
                  </Button>
                </div>
              )}
              {history?.id === e.id && (
                <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                  {history.rows.map((r) => (
                    <li
                      key={r.revision}
                      className="whitespace-pre-line break-words"
                    >
                      v{r.revision} until {formatIST(r.changed_at)}: {r.content}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>

        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Input
              className="min-w-40 flex-1"
              placeholder="Title"
              value={form.title}
              maxLength={200}
              onChange={(e) =>
                setForm((f) => ({ ...f, title: e.target.value }))
              }
              data-ocid="agent.knowledge.title"
            />
            <select
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={form.kind}
              onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}
              aria-label="Kind"
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>
          <Textarea
            rows={4}
            maxLength={8000}
            placeholder={
              mine
                ? "Something the agent should remember about how you work"
                : "A process, term, customer requirement, machine capability, policy…"
            }
            value={form.content}
            onChange={(e) =>
              setForm((f) => ({ ...f, content: e.target.value }))
            }
            data-ocid="agent.knowledge.content"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={busy || !form.content.trim()}
              onClick={save}
              data-ocid="agent.knowledge.save"
            >
              {form.id ? "Save change" : mine || editor ? "Add" : "Propose"}
            </Button>
            {form.id && (
              <Button size="sm" variant="ghost" onClick={() => setForm(blank)}>
                Cancel
              </Button>
            )}
            {!mine && editor && (
              <label className="cursor-pointer text-xs underline">
                Add from a PDF, Word or text file
                <input
                  type="file"
                  className="sr-only"
                  accept=".pdf,.docx,.txt,.md"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void importFile(f);
                  }}
                />
              </label>
            )}
            {mine && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  window.confirm("Delete your stored conversation history?") &&
                  run(async () => {
                    check(
                      await getSupabase()
                        .from("agent_turns")
                        .delete()
                        .eq("user_id", currentUser?.id)
                        .select("id"),
                    );
                    // a waiting Confirm holds the same conversation
                    await dropWaiting(currentUser?.id ?? "");
                  }, "Conversation history deleted")
                }
              >
                Delete my conversation history
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
