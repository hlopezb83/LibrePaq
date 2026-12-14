import { extractCompanyCandidatesFromCfdiXml, type CfdiCompanyCandidate } from './cfdi-company-extractor';
import { extractCsfWithGemini } from './gemini-csf-extractor';
import { sanitizeSatCompanyName, type ExtractedCsfCompany } from './sat-csf-types';
import { extractCompanyFromCsfText } from './csf-document-text';
export { extractCompanyFromCsfText } from './csf-document-text';

export { sanitizeSatCompanyName, type ExtractedCsfCompany };

export function convertCsfToCandidate(csf: ExtractedCsfCompany): CfdiCompanyCandidate {
  const normalizedName = csf.personType === 'MORAL' ? sanitizeSatCompanyName(csf.name) : csf.name;
  return {
    role: 'EMISOR',
    rfc: csf.rfc,
    name: normalizedName,
    personType: csf.personType,
    regimenFiscal: csf.regimenFiscal,
    codigoPostal: csf.codigoPostal
  };
}

/**
 * Descomprime un buffer de flujo zlib / FlateDecode usando la Web Stream API nativa.
 */
async function decompressFlate(bytes: Uint8Array): Promise<string> {
  if (bytes.length < 2) return '';
  if (typeof process !== 'undefined' && process.versions?.node) {
    try {
      const zlib = await import(/* @vite-ignore */ 'node:zlib');
      try {
        return zlib.inflateSync(bytes).toString('latin1');
      } catch {
        try {
          return zlib.inflateRawSync(bytes).toString('latin1');
        } catch {
          return '';
        }
      }
    } catch {
      // Fallback a Web Streams en navegador
    }
  }

  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const body = new Blob([bytes as BlobPart]);
      const res = new Response(body);
      if (!res.body) continue;
      const stream = res.body.pipeThrough(new DecompressionStream(format));
      const text = await new Response(stream).text().catch(() => '');
      if (text && text.length > 5) return text;
    } catch {
      // Intentar el siguiente formato
    }
  }
  return '';
}

/**
 * Extrae texto visible de operadores PDF (Tj, TJ, y texto entre paréntesis).
 */
function extractTextFromPdfStream(streamContent: string): string {
  const chunks: string[] = [];
  const parenRegex = /\(((?:[^()\\]|\\.)+)\)\s*(?:Tj|'|")/g;
  const unescapePdf = (s: string) => s.replace(/\\([()\\])/g, '$1');
  let match: RegExpExecArray | null;

  while ((match = parenRegex.exec(streamContent)) !== null) {
    if (match[1]) {
      chunks.push(unescapePdf(match[1]));
    }
  }

  // También buscar bloques TJ: [ (Texto) -12 (Otro) ] TJ
  const tjRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((match = tjRegex.exec(streamContent)) !== null) {
    if (match[1]) {
      const subParens = match[1].match(/\(((?:[^()\\]|\\.)+)\)/g);
      if (subParens) {
        chunks.push(subParens.map((s) => unescapePdf(s.slice(1, -1))).join(''));
      }
    }
  }

  return chunks.length > 0 ? chunks.join('\n') : streamContent;
}

export type CsfGeminiExtractorFn = (
  fileBytes: ArrayBuffer | Uint8Array,
  mimeType?: string
) => Promise<ExtractedCsfCompany | null>;

/**
 * Extrae datos fiscales desde un archivo binario de Constancia SAT (PDF o texto).
 */
export async function extractCompanyFromCsfFile(
  fileBytes: ArrayBuffer | Uint8Array,
  geminiExtractor: CsfGeminiExtractorFn = extractCsfWithGemini
): Promise<ExtractedCsfCompany | null> {
  const uint8 = fileBytes instanceof Uint8Array ? fileBytes : new Uint8Array(fileBytes);
  const rawString = new TextDecoder('latin1').decode(uint8);

  // Si no es un PDF (por ejemplo, archivo de texto o exportación de CIF)
  if (!rawString.startsWith('%PDF')) {
    return extractCompanyFromCsfText(rawString);
  }

  let consolidatedText = rawString;

  // Buscar todos los bloques de stream ... endstream
  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let streamMatch: RegExpExecArray | null;

  while ((streamMatch = streamPattern.exec(rawString)) !== null) {
    const rawContent = streamMatch[1];
    if (!rawContent) continue;

    const streamStartIndex = streamMatch.index + streamMatch[0].indexOf(rawContent);
    const streamEndIndex = streamStartIndex + rawContent.length;
    const streamBytes = uint8.subarray(streamStartIndex, streamEndIndex);

    // Intentar descompresión FlateDecode
    const decompressed = await decompressFlate(streamBytes);
    if (decompressed) {
      const extracted = extractTextFromPdfStream(decompressed);
      consolidatedText += `\n${extracted}`;
    } else {
      const extracted = extractTextFromPdfStream(rawContent);
      consolidatedText += `\n${extracted}`;
    }
  }

  const local = extractCompanyFromCsfText(consolidatedText);
  if (local && local.rfc) return local;

  // Fallback con Gemini Vision para PDFs escaneados, imágenes o texto vectorizado
  return geminiExtractor(uint8, 'application/pdf');
}

export interface UploadedCompanyParseResult {
  primary: CfdiCompanyCandidate | null;
  candidates: CfdiCompanyCandidate[];
  source: 'CFDI' | 'CSF';
}

/**
 * Procesa un archivo subido (Factura XML CFDI 4.0 o Constancia SAT en PDF / Imagen / Texto)
 * para autocompletar la empresa en el asistente de alta.
 */
export async function parseUploadedCompanyFile(
  file: File,
  options?: { geminiExtractor?: CsfGeminiExtractorFn }
): Promise<UploadedCompanyParseResult> {
  const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
  const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(file.name);
  const geminiExtractor = options?.geminiExtractor ?? extractCsfWithGemini;

  if (isPdf || isImage) {
    const buffer = await file.arrayBuffer();
    const csf = isPdf
      ? await extractCompanyFromCsfFile(buffer, geminiExtractor)
      : await geminiExtractor(buffer, file.type || 'image/jpeg');

    if (csf && csf.rfc) {
      const cand = convertCsfToCandidate(csf);
      return { primary: cand, candidates: [cand], source: 'CSF' };
    }
    return { primary: null, candidates: [], source: 'CSF' };
  }

  const rawText = await file.text();
  if (rawText.includes('<Comprobante') || rawText.includes('<cfdi:Comprobante')) {
    const { primary, candidates } = extractCompanyCandidatesFromCfdiXml(rawText);
    return { primary, candidates, source: 'CFDI' };
  }

  const csf = extractCompanyFromCsfText(rawText);
  if (csf && csf.rfc) {
    const cand = convertCsfToCandidate(csf);
    return { primary: cand, candidates: [cand], source: 'CSF' };
  }

  return { primary: null, candidates: [], source: 'CFDI' };
}
