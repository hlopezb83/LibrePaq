// El límite de 10 MiB coincide con el adjunto privado de CxP.
export const MAX_PDF = 10 * 1024 * 1024;

// Verificar también la posición real de la tabla de referencias, incluida la variante
// comprimida de PDF 1.5+. Esto comprueba estructura y transporte, no el contenido fiscal.
export async function isPdfDocument(pdf: Blob): Promise<boolean> {
  if (pdf.type.toLowerCase().split(";")[0]?.trim() !== "application/pdf" || pdf.size < 16 || pdf.size > MAX_PDF) {
    return false;
  }
  const header = await pdf.slice(0, 12).text();
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n \t]/.test(header)) return false;
  const trailer = await pdf.slice(-1024).text();
  const match = /startxref\s+(\d+)\s+%%EOF[\t\n\f\r ]*$/.exec(trailer);
  if (!match) return false;
  const offset = Number(match[1]);
  if (!Number.isSafeInteger(offset) || offset < 8 || offset >= pdf.size) return false;
  const index = await pdf.slice(offset, offset + 4096).text();
  return /^xref\s+\d+\s+\d+\s/.test(index) ||
    (/^\d+\s+\d+\s+obj\b/.test(index) && /\/Type\s*\/XRef\b/.test(index));
}

export async function pdfSupport(pdf: Blob): Promise<string | null> {
  if (!await isPdfDocument(pdf)) return null;
  const digest = await crypto.subtle.digest("SHA-256", await pdf.arrayBuffer());
  return "sha256:" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
