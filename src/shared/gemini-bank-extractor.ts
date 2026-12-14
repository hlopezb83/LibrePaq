import { type ExtractedBankStatementData, parseGeminiBankJson } from './bank-document-response';
export { type ExtractedBankMovement, type ExtractedBankStatementData, normalizeBankDate, normalizeNonNegativeAmount, parseGeminiBankJson } from './bank-document-response';

/**
 * Lógica pura de extracción de estados de cuenta bancarios PDF con Gemini Flash
 * (sin APIs de Deno) para compartir entre Hono local, Edge Function y tests Bun.
 */

export type BankPdfFailureCode =
  | 'INVALID_INPUT'
  | 'FILE_TOO_LARGE'
  | 'AI_NOT_CONFIGURED'
  | 'AI_UNAVAILABLE'
  | 'INVALID_DOCUMENT';

export type BankPdfExtractionResult =
  | { ok: true } & ExtractedBankStatementData
  | { ok: false; code: BankPdfFailureCode };

/** 10 MB expresados en caracteres Base64. */
export const MAX_BASE64_LENGTH = 10 * 1024 * 1024;

export const ALLOWED_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

const GEMINI_MODEL = 'gemini-2.5-flash';

const TIMEOUT_MS = 25_000;

const SYSTEM_INSTRUCTION = `
Eres un analista contable y de tesorería bancaria en México (BBVA, Santander, Banorte, Citibanamex, HSBC, Scotiabank, Inbursa).
Extrae los movimientos del estado de cuenta bancario adjunto y devuelve ÚNICAMENTE un objeto JSON válido con la estructura:
{
  "banco": "Nombre del banco",
  "cuenta": "Número o últimos dígitos de cuenta / CLABE",
  "moneda": "MXN o USD",
  "periodo": "YYYY-MM",
  "movimientos": [
    {
      "fecha": "YYYY-MM-DD",
      "referencia": "Folio o referencia bancaria",
      "descripcion": "Concepto del movimiento",
      "cargo": 0,
      "abono": 0
    }
  ]
}
Reglas estrictas:
- Normaliza todas las fechas a formato ISO YYYY-MM-DD.
- cargo (retiro/salida) y abono (depósito/entrada) deben ser números no negativos (>= 0).
- Si el documento NO es un estado de cuenta bancario, devuelve {"banco": null, "movimientos": []}.
`;

export function validateBankPdfRequest(data: unknown, mimeType: unknown): BankPdfFailureCode | null {
  if (typeof data !== 'string' || data.trim().length === 0) return 'INVALID_INPUT';
  if (typeof mimeType !== 'string' || !ALLOWED_MIME_TYPES.includes(mimeType)) return 'INVALID_INPUT';
  if (data.length > MAX_BASE64_LENGTH) return 'FILE_TOO_LARGE';
  return null;
}

export async function extractBankStatementMovements(
  base64Data: string,
  mimeType: string,
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<BankPdfExtractionResult> {
  if (!apiKey) return { ok: false, code: 'AI_NOT_CONFIGURED' };

  const body = JSON.stringify({
    contents: [
      {
        parts: [
          { inline_data: { mime_type: mimeType, data: base64Data } },
          { text: 'Extrae banco, cuenta, moneda, periodo y todos los movimientos del estado de cuenta.' }
        ]
      }
    ],
    system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
    generation_config: { response_mime_type: 'application/json', temperature: 0.1 }
  });

  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS)
      }
    );
    if (!res.ok) {
      return { ok: false, code: 'AI_UNAVAILABLE' };
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
    if (!text) return { ok: false, code: 'AI_UNAVAILABLE' };

    const extracted = parseGeminiBankJson(text);
    if (!extracted) return { ok: false, code: 'INVALID_DOCUMENT' };
    return { ok: true, ...extracted };
  } catch {
    return { ok: false, code: 'AI_UNAVAILABLE' };
  }
}
