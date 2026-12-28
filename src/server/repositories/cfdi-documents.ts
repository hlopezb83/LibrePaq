import { db } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import type { ParsedCfdiPayload } from '../../shared/cfdi-xml';
import { parseCalendarDate } from '../../shared/date-utils';
import { isCfdiBelongingToCompany, extractCfdiFechaPago } from '../../shared/xml-utils';
import type { CfdiDocument, Company } from '../../shared/types';
import { assertPeriodOpen } from './period-locks.repo';
import { repSustitutos } from './rep-sustitutos';
import { deleteCfdiRecordHelper, mapCfdiRowWithExtras, type CfdiRowExtra } from './cfdi-repo-helpers';

export function getCfdiDocuments(companyId: string, opts?: { includeXml?: boolean; vaultOrder?: boolean; backup?: boolean; ids?: string[]; portfolioOnly?: boolean; cancelledOnly?: boolean }): CfdiDocument[] {
  const projection = opts?.includeXml
    ? 'c.*'
    : `c.id, c.company_id, c.uuid, c.fecha, c.fecha_pago, c.tipo_comprobante, c.direction, c.serie, c.folio,
       c.emisor_rfc, c.emisor_nombre, c.receptor_rfc, c.receptor_nombre, c.concepto_principal,
       c.clave_prod_serv, c.moneda, c.tipo_cambio, c.subtotal, c.descuento, c.iva_trasladado,
       c.isr_retenido, c.iva_retenido, c.total, c.metodo_pago, c.forma_pago, c.uso_cfdi,
       c.uuid_relacionado, c.status_sat, c.validacion_efos, c.es_cancelable, c.estatus_cancelacion,
       c.poliza_id, c.deductible_pct, c.is_foreign_no_cfdi, c.tax_breakdown, c.related_docs,
       c.exportacion, c.informacion_global, c.carta_porte, c.tipo_cambio_invalido,
       CASE WHEN c.tipo_comprobante = 'N' OR (c.tipo_comprobante = 'P' AND
         (coalesce(c.fecha_pago,'') = '' OR coalesce(trim(c.related_docs),'') IN ('','null','[]') OR
          CASE WHEN json_valid(c.related_docs) THEN json_array_length(c.related_docs)>1 AND instr(c.related_docs,'"impuestosPago"')=0 ELSE 0 END))
         THEN c.xml_raw ELSE '' END as xml_raw`;

  const ids = opts?.ids;
  if (ids?.length === 0) return [];
  const rows = db
    .query<CfdiRowExtra, string[]>(`
      SELECT ${projection}, (p.tipo || '-' || p.folio) as poliza_folio
      FROM cfdi_documents c
      LEFT JOIN polizas p ON c.poliza_id = p.id
      WHERE c.company_id = ? ${ids ? 'AND c.id IN (' + ids.map(() => '?').join(',') + ')' : ''}
      ${opts?.cancelledOnly ? "AND c.status_sat='CANCELADO'" : ''}
      ${opts?.portfolioOnly ? "AND (c.tipo_comprobante IN ('P','E') OR (c.tipo_comprobante='I' AND (c.metodo_pago='PPD' OR c.status_sat='CANCELADO')))" : ''}
      ORDER BY c.fecha DESC, c.id ${opts?.vaultOrder ? 'ASC' : 'DESC'}
    `)
    .iterate(companyId, ...(ids ?? []));

  const documents: CfdiDocument[] = [];
  for (const row of rows) {
    const doc = mapCfdiRowWithExtras(row);
    if (opts?.backup) {
      doc.deductiblePct ??= 100;
      doc.createdAt = row.created_at || undefined;
    }
    documents.push(doc);
  }
  if (!opts?.backup && documents.some(d => d.tipoComprobante === 'P')) {
    const replacements = repSustitutos(companyId);
    for (const doc of documents) {
      const replacement = replacements.get(doc.id);
      if (replacement) doc.repSustituto = replacement;
    }
  }
  return documents;
}

export function getCfdiXml(cfdiId: string): string | null {
  const row = db
    .query('SELECT xml_raw FROM cfdi_documents WHERE id = ?')
    .get(cfdiId) as { xml_raw: string } | null;
  return row ? row.xml_raw : null;
}

export function getCfdiById(cfdiId: string): CfdiDocument | null {
  const row = db
    .query(`
      SELECT c.*, (p.tipo || '-' || p.folio) as poliza_folio
      FROM cfdi_documents c
      LEFT JOIN polizas p ON c.poliza_id = p.id
      WHERE c.id = ?
    `)
    .get(cfdiId) as CfdiRowExtra | null;
  return row ? mapCfdiRowWithExtras(row) : null;
}

type SqliteBindValue = string | number | null;

let _insertCfdiStmt: { run: (...args: SqliteBindValue[]) => unknown } | null = null;

const insertCfdiStmt = {
  run: (...args: SqliteBindValue[]) => {
    if (!_insertCfdiStmt) {
      _insertCfdiStmt = db.prepare(`
        INSERT INTO cfdi_documents (
          id, company_id, uuid, fecha, fecha_pago, tipo_comprobante, direction, serie, folio,
          emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre,
          concepto_principal, clave_prod_serv, moneda, tipo_cambio,
          subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total,
          metodo_pago, forma_pago, uso_cfdi, uuid_relacionado, status_sat, poliza_id,
          tax_breakdown, related_docs, exportacion, informacion_global, carta_porte, tipo_cambio_invalido, xml_raw
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VIGENTE', NULL, ?, ?, ?, ?, ?, ?, ?)
      `);
    }
    return _insertCfdiStmt.run(...args);
  }
};

export function insertParsedCfdiRecord(
  company: Company,
  parsed: ParsedCfdiPayload
): CfdiDocument {
  assertAccountingInvariant(
    isCfdiBelongingToCompany(parsed, company.rfc),
    'CFDI_RFC_MISMATCH',
    `El CFDI ${parsed.uuid} (${parsed.emisorRfc} → ${parsed.receptorRfc}) no corresponde al RFC de la empresa (${company.rfc}).`
  );
  const existing = db
    .query('SELECT id FROM cfdi_documents WHERE company_id = ? AND uuid = ?')
    .get(company.id, parsed.uuid) as { id: string } | null;

  assertAccountingInvariant(
    existing === null,
    'DUPLICATE_CFDI_UUID',
    `El CFDI con UUID ${parsed.uuid} ya existe en el ADD.`
  );

  const paymentDate = parsed.tipoComprobante === 'P' || parsed.tipoComprobante === 'N'
    ? parsed.fechaPago?.trim() || extractCfdiFechaPago(parsed.xmlRaw, parsed.tipoComprobante)
    : null;
  const effectiveDate = paymentDate || parsed.fecha;
  const { year: effYear, month: effPeriod } = parseCalendarDate(
    effectiveDate,
    company.currentYear,
    company.currentPeriod
  );
  assertPeriodOpen(company.id, effYear, effPeriod);

  const direction: 'EMITIDO' | 'RECIBIDO' =
    parsed.emisorRfc.toUpperCase() === company.rfc.toUpperCase() ? 'EMITIDO' : 'RECIBIDO';

  const id = `cfdi_${crypto.randomUUID().slice(0, 8)}`;
  insertCfdiStmt.run(
    id,
    company.id,
    parsed.uuid,
    parsed.fecha,
    paymentDate,
    parsed.tipoComprobante,
    direction,
    parsed.serie,
    parsed.folio,
    parsed.emisorRfc,
    parsed.emisorNombre,
    parsed.receptorRfc,
    parsed.receptorNombre,
    parsed.conceptoPrincipal,
    parsed.claveProdServ,
    parsed.moneda,
    parsed.tipoCambio,
    parsed.subtotal,
    parsed.descuento,
    parsed.ivaTrasladado,
    parsed.isrRetenido,
    parsed.ivaRetenido,
    parsed.total,
    parsed.metodoPago,
    parsed.formaPago,
    parsed.usoCfdi,
    parsed.uuidRelacionado || null,
    parsed.taxBreakdown ? JSON.stringify(parsed.taxBreakdown) : null,
    parsed.relatedDocs ? JSON.stringify(parsed.relatedDocs) : null,
    parsed.exportacion ?? null,
    parsed.informacionGlobal ? JSON.stringify(parsed.informacionGlobal) : null,
    parsed.cartaPorte ? JSON.stringify(parsed.cartaPorte) : null,
    parsed.tipoCambioInvalido ? 1 : 0,
    parsed.xmlRaw
  );

  const created = getCfdiById(id);
  assertAccountingInvariant(created !== null, 'CFDI_INSERT_FAILED', 'No se pudo registrar el CFDI.');
  return created;
}

export function deleteCfdiRecord(cfdiId: string): {
  found: boolean;
  hasPoliza: boolean;
  deleted: boolean;
} {
  return deleteCfdiRecordHelper(cfdiId);
}
