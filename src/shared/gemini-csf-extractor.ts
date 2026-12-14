import { sanitizeSatCompanyName, type ExtractedCsfCompany } from './sat-csf-types';
import { normalizeSatRegimenFiscal, parseGeminiCsfResponseText } from './csf-response';
export { normalizeSatRegimenFiscal, parseGeminiCsfResponseText } from './csf-response';
import { bufferToBase64, normalizeCsfMimeType, buildGeminiCsfRequestPayload } from './csf-request';
export { bufferToBase64, normalizeCsfMimeType, buildGeminiCsfRequestPayload } from './csf-request';

/**
 * Resuelve la clave de API de Gemini únicamente desde variables de entorno de servidor (Node/Bun).
 * Nunca lee variables VITE_* para evitar exposición en el bundle público del cliente.
 */
export function getGeminiApiKey(): string | null {
  if (typeof process !== 'undefined' && process.env) {
    return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || null;
  }
  return null;
}

export type CsfEdgeFunctionInvoker = <T>(
  name: string,
  options?: { body: Record<string, unknown> }
) => Promise<{ data: T | null; error: unknown }>;

export type GeminiCsfFetchImpl = (url: string, init: RequestInit) => Promise<Response>;

let customEdgeInvoker: CsfEdgeFunctionInvoker | null = null;

let registeredGeminiFetch: GeminiCsfFetchImpl | null = null;

export function setCsfEdgeFunctionInvoker(invoker: CsfEdgeFunctionInvoker | null): void {
  customEdgeInvoker = invoker;
}

export function setGeminiCsfFetch(fetcher: GeminiCsfFetchImpl | null): void {
  registeredGeminiFetch = fetcher;
}

/**
 * Extrae datos fiscales desde una CSF en PDF o imagen utilizando Edge Function o transporte HTTP inyectado.
 */
export async function extractCsfWithGemini(
  fileBytes: ArrayBuffer | Uint8Array,
  mimeType: string = 'application/pdf',
  options?: { fetchImpl?: GeminiCsfFetchImpl }
): Promise<ExtractedCsfCompany | null> {
  const base64Data = bufferToBase64(fileBytes);
  const normalizedMime = normalizeCsfMimeType(mimeType);

  // 1. Invocar Edge Function registrada (GEMINI_API_KEY protegida en servidor)
  if (customEdgeInvoker) {
    try {
      const { data, error } = await customEdgeInvoker<{
        ok: boolean;
        data?: {
          rfc?: string;
          name?: string;
          personType?: 'MORAL' | 'FISICA';
          codigoPostal?: string;
          regimenFiscal?: string;
          curp?: string | null;
        };
        code?: string;
      }>('extract-csf', {
        body: { data: base64Data, mimeType: normalizedMime }
      });
      if (!error && data?.ok && data.data?.rfc) {
        const d = data.data;
        const rfc = String(d.rfc).toUpperCase().trim();
        const personType: 'MORAL' | 'FISICA' = d.personType || (rfc.length === 12 ? 'MORAL' : 'FISICA');
        return {
          rfc,
          name: personType === 'MORAL' ? sanitizeSatCompanyName(d.name || `Contribuyente ${rfc}`) : String(d.name || `Contribuyente ${rfc}`).trim(),
          personType,
          codigoPostal: String(d.codigoPostal || '00000').trim(),
          regimenFiscal: normalizeSatRegimenFiscal(d.regimenFiscal, personType),
          curp: d.curp ? String(d.curp).trim() : undefined
        };
      }
    } catch (err) {
      console.warn('[Gemini Edge Function Fallback]', err);
    }
  }

  // 2. Fallback directo con API Key usando fetch inyectado (o global en entorno de pruebas)
  const apiKey = getGeminiApiKey();
  const isTestEnv = typeof process !== 'undefined' && process.env?.NODE_ENV === 'test';
  const activeFetch =
    options?.fetchImpl ??
    registeredGeminiFetch ??
    (isTestEnv && typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
      ? globalThis.fetch
      : null);
  if (!apiKey || !activeFetch) {
    return null;
  }

  const payload = buildGeminiCsfRequestPayload(base64Data, normalizedMime);
  const models = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  let rawJson: string | undefined;

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const res = await activeFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) continue;

      const jsonResponse = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };
      const text = jsonResponse.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) {
        rawJson = text;
        break;
      }
    } catch {
      continue;
    }
  }

  return rawJson ? parseGeminiCsfResponseText(rawJson) : null;
}
