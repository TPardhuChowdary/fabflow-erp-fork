import { emailSrcDoc, hasRemoteContent } from "@/lib/emailHtml";
import { useMemo, useState } from "react";

/** A received email's HTML. Never add allow-scripts or allow-same-origin to this sandbox. */
export function EmailHtmlFrame({ html }: { html: string }) {
  const [loadImages, setLoadImages] = useState(false);
  const srcDoc = useMemo(
    () => emailSrcDoc(html, loadImages),
    [html, loadImages],
  );
  return (
    <div className="flex-1 min-h-[360px] flex flex-col gap-2">
      {!loadImages && hasRemoteContent(html) && (
        <p className="text-xs text-muted-foreground">
          Remote images are blocked so the sender cannot track you.{" "}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => setLoadImages(true)}
            data-ocid="email_center.load_images"
          >
            Load images
          </button>
        </p>
      )}
      <iframe
        title="Email message"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        className="flex-1 w-full rounded-md border border-border bg-white"
        data-ocid="email_center.body_frame"
      />
    </div>
  );
}
