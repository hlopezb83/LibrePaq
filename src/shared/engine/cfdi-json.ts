import type { CfdiCartaPorte, CfdiInformacionGlobal, CfdiRelatedDoc, CfdiTaxBreakdown } from '../types';
import { parseCfdiXmlString } from '../cfdi-xml';

function parse(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  if (!raw.trim()) return null;
  try { return JSON.parse(raw); }
  catch { throw Error('Datos de CFDI ilegibles. Revise el comprobante original.'); }
}

function record(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}
function numeric(row: Record<string, unknown>, names: string[]) {
  return names.every(k => row[k] == null || Number.isFinite(row[k]));
}
function related(value: unknown): value is CfdiRelatedDoc {
  return record(value) && typeof value.idDocumento === 'string' && !!value.idDocumento.trim() &&
    (value.impuestosPago == null || (record(value.impuestosPago) &&
      numeric(value.impuestosPago, ['base16','iva16','base8','iva8','base0','baseExento','ieps','isrRet','ivaRet']))) &&
    numeric(value, ['numParcialidad','impSaldoAnt','impPagado','impSaldoInsoluto','pagoTipoCambio','equivalenciaDr']) &&
    ['monedaDr','pagoMoneda','fechaPago'].every(k => value[k] == null || typeof value[k] === 'string') &&
    (value.traslados == null || (Array.isArray(value.traslados) &&
      value.traslados.every(t => record(t) && numeric(t,['base','importe']))));
}

export function needsRepTaxXml(raw: unknown) {
  if (!Array.isArray(raw) || raw.length < 2 || raw.some(d => d?.impuestosPago)) return false;
  return new Set(raw.map(d => typeof d?.fechaPago === 'string' ? d.fechaPago.slice(0, 7) : '')).size > 1;
}

// Distinguir una relación ausente de datos corruptos evita aplicar el total al UUID de respaldo.
export function readRelated(raw: unknown, source?: { tipo_comprobante?: unknown; xml_raw?: unknown }): CfdiRelatedDoc[] | null {
  const docs = parse(raw);
  if (docs != null && (!Array.isArray(docs) || !docs.every(related))) {
    throw Error('Documentos relacionados inválidos en el CFDI.');
  }
  // En los REP anteriores al desglose, uuid_relacionado sólo guarda la primera factura.
  if ((!docs?.length || needsRepTaxXml(docs)) && source?.tipo_comprobante === 'P' &&
      typeof source.xml_raw === 'string' && source.xml_raw.includes('DoctoRelacionado')) {
    const parsed = parseCfdiXmlString(source.xml_raw);
    if (parsed.tipoComprobante === 'P' && parsed.relatedDocs?.length) return parsed.relatedDocs;
  }
  return docs ?? null;
}

function breakdown(value: unknown): value is CfdiTaxBreakdown {
  return record(value) && numeric(value,['base16','iva16','base8','iva8','base0','baseExento','baseNoObjeto','ieps']) &&
    (value.objetoImp == null || typeof value.objetoImp === 'string') &&
    (value.isSyntheticFallback == null || typeof value.isSyntheticFallback === 'boolean');
}
export function readBreakdown(raw: unknown): CfdiTaxBreakdown | null {
  const taxes = parse(raw);
  if (taxes == null) return null;
  if (!breakdown(taxes)) throw Error('Desglose fiscal inválido en el CFDI.');
  return taxes;
}

function globalInfo(value: unknown): value is CfdiInformacionGlobal {
  return record(value) && ['periodicidad','meses','anio'].every(k => typeof value[k] === 'string');
}
export function readGlobal(raw: unknown): CfdiInformacionGlobal | null {
  const info = parse(raw);
  if (info == null) return null;
  if (!globalInfo(info)) throw Error('Información global inválida en el CFDI.');
  return info;
}

function waybill(value: unknown): value is CfdiCartaPorte {
  return record(value) && ['version','idCcp','transpInternac'].every(k => typeof value[k] === 'string') &&
    typeof value.idCcpValid === 'boolean' && numeric(value,['totalDistRec']) &&
    ['hasUbicacionesOrigenDestino','hasMercancias','isComplete'].every(k =>
      value[k] === undefined || typeof value[k] === 'boolean');
}
export function readWaybill(raw: unknown): CfdiCartaPorte | null {
  const info = parse(raw);
  if (info == null) return null;
  if (!waybill(info)) throw Error('Carta Porte inválida en el CFDI.');
  return info;
}
