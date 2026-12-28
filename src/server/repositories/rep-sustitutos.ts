import { XMLValidator } from 'fast-xml-parser';
import { leerEncabezadoCfdi } from '../../shared/cfdi-xml-encabezado';
import { getAttr, type XmlNode } from '../../shared/cfdi-xml-nodes';
import { assertAccountingInvariant } from '../../shared/engine/invariants-and-math';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { CfdiDocument } from '../../shared/types';
import { db } from '../connection';

type Replacement = NonNullable<CfdiDocument['repSustituto']>;
type Row = {
  id: string; uuid: string; direction: string; issuer: string; recipient: string;
  xml: string; folio: string; journal: string | null; polizaId: string | null; polizaFolio: string | null;
};
type Parsed = { links: Set<string>; payments: string };
type Pair = { id: string; original: string; journal: string | null; replacement: Replacement };
const uuidPattern = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/;

// Sólo hijos directos, para no confundir relaciones fiscales con otros nodos del XML.
function children(node: XmlNode, tag: string): XmlNode[] {
  const value = node[tag];
  return (Array.isArray(value) ? value : [value]).filter((item): item is XmlNode =>
    Boolean(item) && typeof item === 'object' && !Array.isArray(item));
}

function parse(row: Row): Parsed | null {
  const raw = row.xml;
  if (!raw || !uuidPattern.test(row.uuid) || Buffer.byteLength(raw) > SAFETY_BOUNDS.MAX_XML_BYTES ||
    raw.includes('<!DOCTYPE')) return null;
  try {
    if (XMLValidator.validate(raw) !== true) return null;
    const root = raw.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, '').trimStart();
    if (!/^<(?:[\w.-]+:)?Comprobante[\s>]/.test(root)) return null;
    const { comprobante } = leerEncabezadoCfdi(raw, { requireStamp: true });
    const complements = children(comprobante, 'Complemento');
    const stamp = complements.flatMap(c => children(c, 'TimbreFiscalDigital'))[0];
    if (getAttr(comprobante, 'TipoDeComprobante') !== 'P' || getAttr(stamp, 'UUID').toUpperCase() !== row.uuid ||
      !row.issuer || !row.recipient || getAttr(children(comprobante, 'Emisor')[0], 'Rfc').toUpperCase() !== row.issuer ||
      getAttr(children(comprobante, 'Receptor')[0], 'Rfc').toUpperCase() !== row.recipient) return null;
    const links = new Set(children(comprobante, 'CfdiRelacionados')
      .filter(g => getAttr(g, 'TipoRelacion') === '04')
      .flatMap(g => children(g, 'CfdiRelacionado')).map(d => getAttr(d, 'UUID').toUpperCase())
      .filter(u => u !== row.uuid && uuidPattern.test(u)));
    const payments: string[] = [];
    const nodes = complements.flatMap(c => children(c, 'Pagos')).flatMap(p => children(p, 'Pago'));
    for (const payment of nodes) {
      const date = getAttr(payment, 'FechaPago').slice(0, 10);
      const currency = getAttr(payment, 'MonedaP');
      for (const doc of children(payment, 'DoctoRelacionado')) {
        const invoice = getAttr(doc, 'IdDocumento').toUpperCase();
        const number = getAttr(doc, 'NumParcialidad');
        if (!uuidPattern.test(invoice) || !/^[1-9]\d*$/.test(number) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[A-Z]{3}$/.test(currency)) return null;
        payments.push([invoice, number, date, currency].join('|'));
      }
    }
    // Se comparan todas las aplicaciones, con multiplicidad, sin asumir el mismo monto o paridad.
    return payments.length ? { links, payments: payments.sort().join(';') } : null;
  } catch {
    return null;
  }
}

const projection = `SELECT c.id, upper(c.uuid) uuid, c.direction, upper(c.emisor_rfc) issuer,
  upper(c.receptor_rfc) recipient, c.xml_raw xml, coalesce(c.serie,'') || coalesce(c.folio,'') folio,
  c.poliza_id journal, p.id polizaId, (p.tipo || '-' || p.folio) polizaFolio
  FROM cfdi_documents c LEFT JOIN polizas p ON c.company_id=p.company_id AND c.poliza_id=p.id
  WHERE c.company_id=? AND c.tipo_comprobante='P'`;

// Agotar ambos cursores antes de validar. En Bun 1.4.3 una excepción mientras
// iterate() está suspendido impide volver a enlazar parámetros a la consulta.
// Conservamos los pares, no los XML completos de la empresa.
function pairs(company: string, conn: typeof db): Pair[] {
  const candidates = new Map<string, Array<{ key: string; replacement: Replacement }>>();
  const rows = conn.query<Row, [string]>(projection + ` AND c.status_sat='VIGENTE'
    AND coalesce(c.tipo_cambio_invalido,0)=0 AND instr(c.xml_raw,'CfdiRelacionados')>0`);
  for (const row of rows.iterate(company)) {
    const data = parse(row);
    if (!data) continue;
    const key = JSON.stringify([row.direction, row.issuer, row.recipient, data.payments]);
    const replacement = { uuid: row.uuid, folio: row.folio || row.uuid.slice(0, 8),
      polizaId: row.polizaId, polizaFolio: row.polizaFolio };
    for (const original of data.links) {
      const list = candidates.get(original) ?? [];
      list.push({ key, replacement });
      candidates.set(original, list);
    }
  }
  if (!candidates.size) return [];
  const matches: Pair[] = [];
  const originals = conn.query<Row, [string, string]>(projection + ' AND upper(c.uuid) IN (SELECT value FROM json_each(?))');
  for (const row of originals.iterate(company, JSON.stringify([...candidates.keys()]))) {
    const data = parse(row);
    if (!data) continue;
    const key = JSON.stringify([row.direction, row.issuer, row.recipient, data.payments]);
    for (const candidate of candidates.get(row.uuid) ?? []) {
      if (candidate.key === key) matches.push({ id: row.id, original: row.uuid, journal: row.journal, replacement: candidate.replacement });
    }
  }
  return matches;
}

export function repSustitutos(company: string) {
  const result = new Map<string, Replacement>();
  for (const { id, replacement } of pairs(company, db)) {
    result.set(id, result.has(id) ? { uuid: '', folio: 'Varios REP por revisar', polizaId: null } : replacement);
  }
  return result;
}

export function assertRepLinks(company: string, journalId: string, uuids: readonly string[], conn = db) {
  if (uuids.length === 0) return;
  const requested = new Set(uuids.map(u => u.trim().toUpperCase()));
  const originals = new Set<string>();
  const selected = new Set<string>();
  const conflicts = new Set<string>();
  for (const pair of pairs(company, conn)) {
    if (originals.has(pair.original)) conflicts.add(pair.original);
    originals.add(pair.original);
    const old = requested.has(pair.original);
    const next = requested.has(pair.replacement.uuid);
    if (next && pair.replacement.polizaId !== journalId) selected.add(pair.original);
    // Comprobar la lista final antes de que syncPolizaCfdisTx quite los enlaces anteriores.
    const keepOriginal = old && !next && pair.journal === journalId;
    const useReplacement = next && !old && (!pair.journal || pair.journal === journalId) &&
      (!pair.replacement.polizaId || pair.replacement.polizaId === journalId);
    assertAccountingInvariant((!old && !next) || keepOriginal || useReplacement,
      'CFDI_REP_SUSTITUTO', 'Este cobro tiene un REP sustituto. Revisa la póliza existente en la Bóveda antes de contabilizar.');
  }
  assertAccountingInvariant(![...selected].some(uuid => conflicts.has(uuid)),
    'CFDI_REP_SUSTITUTO', 'Hay varios REP sustitutos para el cobro. Revisa sus XML en la Bóveda.');
}

export function omittedRepIds(ids: readonly string[]) {
  const omitted = new Set<string>();
  const companies = db.query<{ company: string }, [string]>(`SELECT DISTINCT company_id company FROM cfdi_documents
    WHERE id IN (SELECT value FROM json_each(?)) AND tipo_comprobante='P'`).all(JSON.stringify(ids));
  for (const { company } of companies) {
    for (const id of repSustitutos(company).keys()) omitted.add(id);
  }
  return omitted;
}
