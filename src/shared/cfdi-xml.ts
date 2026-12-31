import { stripXmlAddenda } from './xml-utils';
import type { CfdiCartaPorte, CfdiExportacion, CfdiInformacionGlobal, CfdiRelatedDoc, CfdiTaxBreakdown, CfdiTipo } from './types';
import type { CfdiFields } from '../../supabase/functions/_shared/cfdi-types';
import { interpretarCfdi } from '../../supabase/functions/_shared/cfdi-parser';
import { xmlReader } from './cfdi-xml-nodes';
import { parseStandardImpuestos } from './cfdi-xml-complements';
import { leerEncabezadoCfdi } from './cfdi-xml-encabezado';

export { escapeXmlAttr, decodeXmlEntities } from './xml-utils';
export { buildCfdi40Xml } from './cfdi-xml-builder';

export interface ParsedCfdiPayload extends CfdiFields {
  tipoComprobante: CfdiTipo;
  metodoPago: 'PUE' | 'PPD';
  uuidRelacionado?: string | null;
  taxBreakdown?: CfdiTaxBreakdown | null;
  relatedDocs?: CfdiRelatedDoc[] | null;
  exportacion?: CfdiExportacion;
  informacionGlobal?: CfdiInformacionGlobal | null;
  cartaPorte?: CfdiCartaPorte | null;
  xmlRaw: string;
}

export function extractNominaOtrosPagos(xmlRaw: string): number {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean || !clean.includes('TotalOtrosPagos')) return 0;
  // Ronda 16 (P0-18): suma TODOS los nodos <nomina12:Nomina>, no solo el primero.
  let sum = 0;
  for (const m of clean.matchAll(/TotalOtrosPagos=["']([0-9]+(?:\.[0-9]+)?)["']/gi)) {
    sum += Number.parseFloat(m[1] ?? '0') || 0;
  }
  return Number(sum.toFixed(2));
}

export function parseCfdiXmlString(
  xmlRaw: string,
  opts?: { requireStamp?: boolean }
): ParsedCfdiPayload {
  const header = leerEncabezadoCfdi(xmlRaw, opts);
  return { ...interpretarCfdi(xmlReader, header, parseStandardImpuestos), xmlRaw };
}
