import { useAuth } from "@/AuthContext";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatIST } from "@/lib/businessDate";
import { saveBlob } from "@/lib/documentPdf";
import { shareAccess } from "@/lib/share/access";
import {
  canNativeShareFiles,
  isShareAbort,
  shareMessage,
  whatsappShareUrl,
} from "@/lib/share/capabilities";
import {
  type SecureLink,
  type ShareDoc,
  type ShareFile,
  type ShareMethod,
  createSecureLink,
  getShareSettings,
  recordShare,
  revokeSecureLink,
} from "@/lib/share/shareApi";
import { useShareStore } from "@/lib/share/shareStore";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import EmailComposerDialog, { type ComposerMode } from "./EmailComposerDialog";
import ShareHistoryList from "./ShareHistoryList";

const fmtSize = (n: number) =>
  n >= 1048576
    ? `${(n / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;

type Prepared = { file?: ShareFile; error?: string };

function Section(props: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {props.title}
      </h3>
      <div className="flex flex-wrap gap-2">{props.children}</div>
      {props.note && (
        <p className="text-xs text-muted-foreground">{props.note}</p>
      )}
    </section>
  );
}

function ShareBody({ docs }: { docs: ShareDoc[] }) {
  const close = useShareStore((s) => s.close);
  const { currentUser } = useAuth();
  const [prepared, setPrepared] = useState<Record<string, Prepared>>({});
  const [composer, setComposer] = useState<ComposerMode>();
  const [showHistory, setShowHistory] = useState(false);
  const [links, setLinks] = useState<{ doc: ShareDoc; link: SecureLink }[]>([]);
  const [busy, setBusy] = useState<string>();

  // Generate every file up front: navigator.share() must run inside the click, so the bytes
  // have to be ready before the user presses a button.
  useEffect(() => {
    setPrepared({});
    // After the effect has returned: the renderers use flushSync, which React ignores inside a commit.
    const t = setTimeout(() => {
      for (const d of docs) {
        d.getFile()
          .then((file) => setPrepared((p) => ({ ...p, [d.id]: { file } })))
          .catch((e: Error) =>
            setPrepared((p) => ({
              ...p,
              [d.id]: { error: e.message || "Could not prepare" },
            })),
          );
      }
    }, 0);
    return () => clearTimeout(t);
  }, [docs]);

  const files = useMemo(
    () =>
      Object.fromEntries(
        docs.map((d) => [d.id, prepared[d.id]?.file]),
      ) as Record<string, ShareFile | undefined>,
    [docs, prepared],
  );
  const ready = docs.every((d) => files[d.id]);
  const failed = docs.find((d) => prepared[d.id]?.error);

  // What the signed-in user may do: the weakest right across all selected documents.
  const access = useMemo(() => {
    const per = docs.map((d) => shareAccess(currentUser, d.type));
    return {
      download: per.every((a) => a.download),
      print: per.every((a) => a.print),
      share: per.every((a) => a.share),
      link: per.every((a) => a.link),
      email: per.every((a) => a.email),
    };
  }, [docs, currentUser]);

  const nativeFiles = ready
    ? docs.map(
        (d) =>
          new File(
            [(files[d.id] as ShareFile).blob],
            (files[d.id] as ShareFile).fileName,
            { type: (files[d.id] as ShareFile).blob.type || "application/pdf" },
          ),
      )
    : [];
  const nativeOk = ready && canNativeShareFiles(nativeFiles);
  const single = docs.length === 1 ? docs[0] : undefined;
  const heading = single ? single.title : `${docs.length} documents`;

  const record = (method: ShareMethod) =>
    Promise.all(docs.map((d) => recordShare(d, method)));

  async function nativeShare(method: ShareMethod, withText: boolean) {
    try {
      await navigator.share({
        files: nativeFiles,
        ...(withText ? { title: heading, text: heading } : {}),
      });
      void record(method);
    } catch (e) {
      if (isShareAbort(e)) return; // user closed the sheet
      toast.error("The share sheet could not be opened on this device.");
    }
  }

  async function makeLinks(): Promise<
    { doc: ShareDoc; link: SecureLink }[] | undefined
  > {
    try {
      const st = await getShareSettings();
      const made: { doc: ShareDoc; link: SecureLink }[] = [];
      for (const d of docs)
        made.push({
          doc: d,
          link: await createSecureLink(
            d,
            files[d.id] as ShareFile,
            st.linkExpiryDays,
          ),
        });
      setLinks((cur) => [...cur, ...made]);
      return made;
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not create the link.",
      );
      return undefined;
    }
  }

  const linkText = (made: { doc: ShareDoc; link: SecureLink }[]) => {
    const body = made.map((m) => `${m.doc.title}\n${m.link.url}`).join("\n\n");
    return `${body}\n(valid until ${formatIST(made[0].link.expiresAt)})`;
  };

  async function whatsappLink() {
    setBusy("wa-link");
    // Open the window synchronously (browsers block popups after an await), then point it at WhatsApp.
    const win = window.open("", "_blank");
    const made = await makeLinks();
    setBusy(undefined);
    if (!made) return win?.close();
    const url = whatsappShareUrl(
      `${shareMessage(heading)}
${linkText(made)}`,
    );
    if (win) win.location.href = url;
    else window.location.assign(url);
    void record("whatsapp_link");
    toast.success("WhatsApp opened with the secure link", {
      description: "Choose the contact or group and press Send.",
    });
  }

  function downloadAll() {
    for (const d of docs)
      saveBlob(
        (files[d.id] as ShareFile).blob,
        (files[d.id] as ShareFile).fileName,
      );
  }

  function whatsappDownload() {
    downloadAll();
    window.open(whatsappShareUrl(heading), "_blank", "noopener");
    void record("whatsapp_download");
    toast.info("PDF downloaded — WhatsApp opened", {
      description:
        "WhatsApp cannot attach a file automatically on a computer. Choose the chat, then attach the downloaded PDF with the paperclip (or drag it in).",
      duration: 12000,
    });
  }

  async function copyLink() {
    setBusy("copy");
    const made = await makeLinks();
    setBusy(undefined);
    if (!made) return;
    try {
      await navigator.clipboard.writeText(
        made.map((m) => m.link.url).join("\n"),
      );
      toast.success(made.length > 1 ? "Links copied" : "Link copied", {
        description: `Valid until ${formatIST(made[0].link.expiresAt)}`,
      });
    } catch {
      toast.info("Link created — copy it from the list below.");
    }
  }

  const off = !ready;
  const fileList = (
    <ul className="space-y-1 rounded-md border p-2 text-xs">
      {docs.map((d) => (
        <li key={`${d.type}:${d.id}`} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{d.fileName}</span>
          <span className="text-muted-foreground">
            {prepared[d.id]?.error
              ? "failed"
              : files[d.id]
                ? fmtSize((files[d.id] as ShareFile).blob.size)
                : "preparing…"}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2"
            disabled={!files[d.id]}
            onClick={() => {
              const url = URL.createObjectURL((files[d.id] as ShareFile).blob);
              window.open(url, "_blank", "noopener");
              setTimeout(() => URL.revokeObjectURL(url), 60_000);
            }}
          >
            Preview
          </Button>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <Dialog open={!composer} onOpenChange={(o) => !o && close()}>
        <DialogContent
          size="md"
          className="max-h-[92vh] overflow-y-auto"
          data-ocid="share.dialog"
        >
          <DialogHeader>
            <DialogTitle>Share</DialogTitle>
            <DialogDescription>{heading}</DialogDescription>
          </DialogHeader>
          <div className="min-w-0 space-y-4">
            {fileList}
            {failed && (
              <p className="text-xs text-destructive">
                Could not prepare {failed.title}: {prepared[failed.id]?.error}
              </p>
            )}

            <Section
              title="WhatsApp"
              note={
                nativeOk
                  ? "Share PDF opens this device's share sheet — pick WhatsApp, then the contact or group."
                  : "This browser can't hand a PDF straight to WhatsApp. Send a secure link, or download the PDF and attach it in WhatsApp."
              }
            >
              <Button
                variant="outline"
                disabled={off || !access.share || !nativeOk}
                onClick={() => void nativeShare("whatsapp_pdf", false)}
                data-ocid="share.whatsapp_pdf"
              >
                Share PDF
              </Button>
              <Button
                variant="outline"
                disabled={off || !access.link || busy === "wa-link"}
                onClick={() => void whatsappLink()}
                data-ocid="share.whatsapp_link"
              >
                {busy === "wa-link" ? "Creating link…" : "Share secure link"}
              </Button>
              <Button
                variant="outline"
                disabled={off || !access.download || !access.share}
                onClick={whatsappDownload}
                data-ocid="share.whatsapp_download"
              >
                Download & open WhatsApp
              </Button>
            </Section>

            <Section
              title="Email"
              note={
                access.email
                  ? undefined
                  : "Emailing needs the email.send permission and a share permission for this document."
              }
            >
              <Button
                variant="outline"
                disabled={!access.email}
                onClick={() => setComposer("new")}
                data-ocid="share.email_new"
              >
                New email
              </Button>
              <Button
                variant="outline"
                disabled={!access.email}
                onClick={() => setComposer("reply")}
                data-ocid="share.email_reply"
              >
                Reply to an email
              </Button>
              <Button
                variant="outline"
                disabled={!access.email}
                onClick={() => setComposer("forward")}
                data-ocid="share.email_forward"
              >
                Forward an email
              </Button>
            </Section>

            <Section title="More">
              <Button
                variant="outline"
                disabled={off || !access.share || !nativeOk}
                onClick={() => void nativeShare("native", true)}
                data-ocid="share.native"
              >
                Share via device…
              </Button>
              <Button
                variant="outline"
                disabled={off || !access.link || busy === "copy"}
                onClick={() => void copyLink()}
                data-ocid="share.copy_link"
              >
                {busy === "copy" ? "Creating link…" : "Copy secure link"}
              </Button>
              <Button
                variant="outline"
                disabled={off || !access.download}
                onClick={() => {
                  downloadAll();
                  void record("download");
                }}
                data-ocid="share.download"
              >
                Download PDF
              </Button>
              {single?.print && (
                <Button
                  variant="outline"
                  disabled={!access.print}
                  onClick={() => {
                    void single.print?.();
                    void record("print");
                  }}
                  data-ocid="share.print"
                >
                  Print
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => setShowHistory((v) => !v)}
                data-ocid="share.history_toggle"
              >
                {showHistory ? "Hide history" : "Sharing history"}
              </Button>
            </Section>

            {links.length > 0 && (
              <section className="space-y-1.5" data-ocid="share.links">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Secure links created
                </h3>
                {links.map(({ doc, link }) => (
                  <div key={link.id} className="rounded-md border p-2 text-xs">
                    <div className="font-medium">{doc.title}</div>
                    <input
                      readOnly
                      aria-label={`Link for ${doc.title}`}
                      className="mt-1 w-full rounded border bg-muted/40 px-1 py-0.5"
                      value={link.url}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <div className="mt-1 flex items-center gap-2 text-muted-foreground">
                      Valid until {formatIST(link.expiresAt)}
                      <Button
                        size="sm"
                        variant="outline"
                        className="ml-auto h-6 px-2"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(link.url)
                            .then(() => toast.success("Copied"))
                        }
                      >
                        Copy
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2"
                        onClick={() =>
                          revokeSecureLink(link.id)
                            .then(() => {
                              setLinks((l) =>
                                l.filter((x) => x.link.id !== link.id),
                              );
                              toast.success("Link revoked");
                            })
                            .catch((e: Error) => toast.error(e.message))
                        }
                      >
                        Revoke
                      </Button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {showHistory && <ShareHistoryList docs={docs} />}
          </div>
        </DialogContent>
      </Dialog>
      {composer && (
        <EmailComposerDialog
          docs={docs}
          files={files}
          mode={composer}
          onClose={() => setComposer(undefined)}
        />
      )}
    </>
  );
}

/** Mounted once in App: renders the Share dialog whenever openShare() has been called. */
export default function ShareHost() {
  const docs = useShareStore((s) => s.docs);
  return docs && docs.length > 0 ? (
    <ShareBody key={docs.map((d) => d.id).join("|")} docs={docs} />
  ) : null;
}
