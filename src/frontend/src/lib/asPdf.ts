/** The drawing module stores PDFs, so a photographed drawing becomes a one-page PDF. */
export async function asPdf(blob: Blob): Promise<{ pdf: Blob; pages: number }> {
  const { PDFDocument } = await import("pdf-lib");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes[0] === 0x25 && bytes[1] === 0x50) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    return {
      pdf: new Blob([bytes], { type: "application/pdf" }),
      pages: doc.getPageCount(),
    };
  }
  const doc = await PDFDocument.create();
  const image =
    bytes[0] === 0x89 ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  doc
    .addPage([image.width, image.height])
    .drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  return {
    pdf: new Blob([new Uint8Array(await doc.save())], {
      type: "application/pdf",
    }),
    pages: 1,
  };
}
