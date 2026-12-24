/** CSV with spreadsheet formula injection neutralised (names are user input). */
export function toCsv(rows: (string | number | undefined)[][]): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          let s = String(v ?? "");
          if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(","),
    )
    .join("\r\n");
}

export function downloadCsv(
  fileName: string,
  rows: (string | number | undefined)[][],
) {
  const url = URL.createObjectURL(
    new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
