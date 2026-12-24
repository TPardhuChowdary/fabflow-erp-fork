// A printed line description with its muted work-category text. Inline styles
// only: the PDF and print windows have no app CSS.
import type { ReactNode } from "react";

export function ItemText({
  desc,
  secondary,
}: { desc: ReactNode; secondary?: string }) {
  return (
    <>
      <div style={{ whiteSpace: "pre-line" }}>{desc}</div>
      {secondary && (
        <div
          style={{
            whiteSpace: "pre-line",
            fontSize: "0.85em",
            fontWeight: 400,
            lineHeight: 1.35,
            color: "#6b7280",
            marginTop: "1px",
          }}
        >
          {secondary}
        </div>
      )}
    </>
  );
}
