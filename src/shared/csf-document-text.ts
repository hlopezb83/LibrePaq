import { REGIMENES_FISCALES_SAT } from './sat-constants';
import { sanitizeSatCompanyName, type ExtractedCsfCompany } from './sat-csf-types';

const REGIMEN_KEYWORDS: Array<{ match: RegExp; code: string }> = [
  { match: /simplificado\s+de\s+confianza|resico/i, code: '626' },
  { match: /general\s+de\s+ley\s+personas\s+morales|general\s+de\s+ley/i, code: '601' },
  { match: /personas\s+f[ií]sicas\s+con\s+actividades\s+empresariales/i, code: '612' },
  { match: /actividades\s+empresariales\s+y\s+profesionales/i, code: '612' },
  { match: /sueldos\s+y\s+salarios/i, code: '605' },
  { match: /arrendamiento/i, code: '606' },
  { match: /fines\s+no\s+lucrativos/i, code: '603' },
  { match: /incorporaci[oó]n\s+fiscal/i, code: '621' },
  { match: /plataformas\s+tecnol[oó]gicas/i, code: '625' },
  { match: /agr[ií]colas|ganaderas|silv[ií]colas/i, code: '622' },
  { match: /coordinados/i, code: '624' }
];

function resolveRegimenLabel(text: string, personType: 'MORAL' | 'FISICA'): string {
  // Priorizar sección explícita de Regímenes Fiscales para evitar falsos positivos con números de calle (ej. Reforma 601)
  const regimenSectionMatch = text.match(/Reg[ií]menes?\s*:?[\s\S]{0,400}/i);
  const sectionText = regimenSectionMatch ? regimenSectionMatch[0] : '';

  if (sectionText) {
    const secCodeMatch = sectionText.match(/\b(6\d{2})\b/);
    if (secCodeMatch?.[1]) {
      const found = REGIMENES_FISCALES_SAT.find((r) => r.startsWith(secCodeMatch[1]!));
      if (found) return found;
    }
  }

  // Buscar coincidencia descriptiva por palabras clave oficiales
  for (const item of REGIMEN_KEYWORDS) {
    if (item.match.test(text)) {
      const found = REGIMENES_FISCALES_SAT.find((r) => r.startsWith(item.code));
      if (found) return found;
    }
  }

  // Respaldo por código de 3 dígitos únicamente si no se detectó por sección ni nombre
  const codeMatch = text.match(/\b(6\d{2})\b/);
  if (codeMatch?.[1]) {
    const found = REGIMENES_FISCALES_SAT.find((r) => r.startsWith(codeMatch[1]!));
    if (found) return found;
  }

  return personType === 'MORAL'
    ? (REGIMENES_FISCALES_SAT[0] ?? '601 - General de Ley Personas Morales')
    : '612 - Personas Físicas con Actividades Empresariales y Profesionales';
}

function cleanField(val: string): string {
  return val
    .replace(/[()]/g, '')
    .replace(/\\/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrae datos fiscales desde el texto plano de una Constancia de Situación Fiscal (SAT).
 */
export function extractCompanyFromCsfText(rawText: string): ExtractedCsfCompany | null {
  if (!rawText) return null;

  // 1. RFC
  const rfcMatch =
    rawText.match(/(?:RFC|Registro\s+Federal\s+de\s+Contribuyentes)[:\s]+([A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3})(?=$|[^A-Z0-9])/i) ||
    rawText.match(/(?:^|[^A-Z0-9&Ñ])([A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3})(?=$|[^A-Z0-9])/);

  if (!rfcMatch || !rfcMatch[1]) return null;
  const rfc = rfcMatch[1].toUpperCase().trim();
  const personType: 'MORAL' | 'FISICA' = rfc.length === 12 ? 'MORAL' : 'FISICA';

  // 2. CURP (en Personas Físicas)
  const curpMatch = rawText.match(/CURP[:\s]+([A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d)/i);
  const curp = curpMatch && curpMatch[1] ? curpMatch[1].toUpperCase().trim() : undefined;

  // 3. Razón Social o Nombre
  let name = '';
  if (personType === 'FISICA') {
    const nombreMatch = rawText.match(/Nombre\s*(?:\(\s*s\s*\))?[:\s]+([^)\r\n]+)/i);
    const primerAp = rawText.match(/Primer\s+Apellido[:\s]+([^)\r\n]+)/i);
    const segundoAp = rawText.match(/Segundo\s+Apellido[:\s]+([^)\r\n]+)/i);

    if (nombreMatch && primerAp) {
      const parts = [
        cleanField(nombreMatch[1] ?? ''),
        cleanField(primerAp[1] ?? ''),
        segundoAp && segundoAp[1] ? cleanField(segundoAp[1]) : ''
      ].filter(Boolean);
      name = parts.join(' ');
    }
  }

  if (!name) {
    const moralMatch =
      rawText.match(/Denominaci[oó]n\s*\/\s*Raz[oó]n\s*Social[:\s]+([^)\r\n]+)/i) ||
      rawText.match(/Denominacion\s*\/\s*Razon\s*Social[:\s]+([^)\r\n]+)/i) ||
      rawText.match(/Raz[oó]n\s*Social[:\s]+([^)\r\n]+)/i);

    if (moralMatch && moralMatch[1]) {
      name = sanitizeSatCompanyName(cleanField(moralMatch[1]));
    }
  }

  if (!name) {
    name = `Contribuyente ${rfc}`;
  }

  // 4. Código Postal
  const cpMatch =
    rawText.match(/C[oó]digo\s+Postal[:\s]+(\d{5})/i) ||
    rawText.match(/Codigo\s+Postal[:\s]+(\d{5})/i) ||
    rawText.match(/C\.?P\.?[:\s]+(\d{5})/i);
  const codigoPostal = cpMatch && cpMatch[1] ? cpMatch[1].trim() : '';

  // 5. Régimen Fiscal
  const regimenFiscal = resolveRegimenLabel(rawText, personType);

  return {
    rfc,
    name,
    personType,
    codigoPostal,
    regimenFiscal,
    curp
  };
}
