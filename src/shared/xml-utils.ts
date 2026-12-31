/**
 * Utilidades puras e isomórficas para sanitización y escape de XML CFDI y Anexo 24
 */

export { extractCfdiFechaPago, stripXmlAddenda, resolveCfdiPaymentDate } from '../../supabase/functions/_shared/cfdi-payment-date';

/** Valida que el CFDI pertenezca al RFC de la empresa activa (Emisor o Receptor). */
export function isCfdiBelongingToCompany(
  parsed: { emisorRfc?: string | null; receptorRfc?: string | null },
  companyRfc: string | null | undefined
): boolean {
  const target = (companyRfc ?? '').trim().toUpperCase();
  if (!target) return true;
  const emisor = (parsed.emisorRfc ?? '').trim().toUpperCase();
  const receptor = (parsed.receptorRfc ?? '').trim().toUpperCase();
  return emisor === target || receptor === target;
}

export function escapeXmlAttr(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export { decodeXmlEntities } from '../../supabase/functions/_shared/xml-entities';
