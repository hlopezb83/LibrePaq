import {
  bufferToBase64,
  buildGeminiCsfRequestPayload,
  extractCsfWithGemini as extractSharedCsfWithGemini,
  normalizeSatRegimenFiscal,
  parseGeminiCsfResponseText,
  type GeminiCsfFetchImpl
} from '../shared/gemini-csf-extractor';
import type { ExtractedCsfCompany } from '../shared/sat-csf-types';

/**
 * Cliente HTTP para extraer datos fiscales de una CSF con Gemini Vision,
 * inyectando `fetch` explícitamente sobre la lógica pura de `src/shared/gemini-csf-extractor.ts`.
 */
export async function extractCsfWithGemini(
  fileBytes: ArrayBuffer | Uint8Array,
  mimeType: string = 'application/pdf',
  fetchImpl?: GeminiCsfFetchImpl
): Promise<ExtractedCsfCompany | null> {
  const activeFetch: GeminiCsfFetchImpl | undefined =
    fetchImpl ??
    (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
      ? (url, init) => globalThis.fetch(url, init)
      : undefined);
  return extractSharedCsfWithGemini(fileBytes, mimeType, { fetchImpl: activeFetch });
}

export {
  bufferToBase64,
  buildGeminiCsfRequestPayload,
  normalizeSatRegimenFiscal,
  parseGeminiCsfResponseText
};
