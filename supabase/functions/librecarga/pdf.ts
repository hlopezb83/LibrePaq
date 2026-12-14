// Mismo límite que el adjunto de CxP. Nunca convertir el original a texto ni a base64.
export const MAX_PDF = 10 * 1024 * 1024;

export async function pdfSupport(pdf: Blob): Promise<string | null> {
  if (pdf.type.toLowerCase().split(";")[0].trim() !== "application/pdf" || pdf.size < 16 || pdf.size > MAX_PDF) {
    return null;
  }
  const head = await pdf.slice(0, 12).text();
  const tail = await pdf.slice(-1024).text();
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n \t]/.test(head) || !/%%EOF[\t\n\f\r ]*$/.test(tail)) return null;
  const digest = await crypto.subtle.digest("SHA-256", await pdf.arrayBuffer());
  return "sha256:" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
