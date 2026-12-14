import { decodeRecord } from './json-record';
import { sanitizeSatCompanyName, type ExtractedCsfCompany } from './sat-csf-types';
import { REGIMENES_FISCALES_SAT } from './sat-constants';

export function normalizeSatRegimenFiscal(
  rawRegimen: string | undefined,
  personType: 'MORAL' | 'FISICA'
): string {
  const trimmed = (rawRegimen || '').trim();
  const codeMatch = trimmed.match(/\b(6\d{2})\b/);
  const satCode = codeMatch?.[1];
  if (satCode) {
    const found = REGIMENES_FISCALES_SAT.find((r) => r.startsWith(satCode));
    if (found) return found;
  }
  if (trimmed) return trimmed;
  return personType === 'MORAL'
    ? (REGIMENES_FISCALES_SAT[0] ?? '601 - General de Ley Personas Morales')
    : '612 - Personas Físicas con Actividades Empresariales y Profesionales';
}

export function parseGeminiCsfResponseText(rawJson: string): ExtractedCsfCompany | null {
  try {
    let cleanJson = rawJson;
    const fencedMatch = rawJson.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fencedMatch && fencedMatch[1]) {
      cleanJson = fencedMatch[1].trim();
    } else {
      const braceMatch = rawJson.match(/\{[\s\S]*\}/);
      if (braceMatch && braceMatch[0]) cleanJson = braceMatch[0].trim();
    }
    const parsed = decodeRecord(cleanJson);
    if (!parsed || typeof parsed.rfc !== 'string') return null;
    const rfc = parsed.rfc.toUpperCase().replace(/\s/g, '');
    if (!/^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc)) return null;
    if ([parsed.name, parsed.codigoPostal, parsed.curp].some((v) => v != null && typeof v !== 'string')) return null;
    if (parsed.regimenFiscal !== undefined && typeof parsed.regimenFiscal !== 'string') return null;
    const personType: 'MORAL' | 'FISICA' = rfc.length === 12 ? 'MORAL' : 'FISICA';
    const codigoPostal = String(parsed.codigoPostal || '00000').trim();
    const regimenFiscal = normalizeSatRegimenFiscal(parsed.regimenFiscal, personType);
    const rawName = String(parsed.name || `Contribuyente ${rfc}`).trim();
    const name = personType === 'MORAL' ? sanitizeSatCompanyName(rawName) : rawName;

    return {
      rfc,
      name,
      personType,
      codigoPostal,
      regimenFiscal,
      curp: parsed.curp ? String(parsed.curp).trim() : undefined
    };
  } catch {
    return null;
  }
}
