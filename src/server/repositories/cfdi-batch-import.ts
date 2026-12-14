import { db } from '../connection';
import { AccountingInvariantError, assertAccountingInvariant } from '../../shared/accounting-engine';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { normalizeForeignNoCfdiRecord, type ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import { chunkArray } from '../../shared/array-utils';
import { parseCalendarDate } from '../../shared/date-utils';
import { isCfdiBelongingToCompany } from '../../shared/xml-utils';
import type { CfdiDocument, Company } from '../../shared/types';
import { getCfdiById, insertParsedCfdiRecord } from './cfdi-documents';
import { assertPeriodOpen } from './period-locks.repo';

/** Registra un Comprobante Extranjero o Gasto Sin CFDI sin UUID SAT falso y sincroniza proveedor DIOT 05. */
export function insertForeignNoCfdiRecord(
  company: Company,
  payload: ForeignNoCfdiPayload
): CfdiDocument {
  const norm = normalizeForeignNoCfdiRecord(payload, company);
  const { year, month: period } = parseCalendarDate(
    norm.fecha,
    company.currentYear,
    company.currentPeriod
  );
  assertPeriodOpen(company.id, year, period);

  const existing = db
    .query('SELECT id FROM cfdi_documents WHERE company_id = ? AND uuid = ?')
    .get(company.id, norm.uuid) as { id: string } | null;
  assertAccountingInvariant(
    existing === null,
    'DUPLICATE_CFDI_UUID',
    `El comprobante ${norm.uuid} ya existe en el ADD.`
  );

  const id = `cfdi_${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO cfdi_documents (
      id, company_id, uuid, fecha, fecha_pago, tipo_comprobante, direction, serie, folio,
      emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre,
      concepto_principal, clave_prod_serv, moneda, tipo_cambio,
      subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total,
      metodo_pago, forma_pago, uso_cfdi, uuid_relacionado, status_sat, poliza_id,
      deductible_pct, is_foreign_no_cfdi, tax_breakdown, related_docs, xml_raw
    ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, NULL, 'VIGENTE', NULL, ?, 1, ?, NULL, '')
  `).run(
    id, company.id, norm.uuid, norm.fecha, norm.tipoComprobante, norm.direction, norm.serie, norm.folio,
    norm.emisorRfc, norm.emisorNombre, norm.receptorRfc, norm.receptorNombre,
    norm.conceptoPrincipal, norm.claveProdServ, norm.moneda, norm.tipoCambio,
    norm.subtotal, norm.ivaTrasladado, norm.isrRetenido, norm.ivaRetenido, norm.total,
    norm.metodoPago, norm.formaPago, norm.usoCfdi, norm.deductiblePct,
    JSON.stringify(norm.taxBreakdown)
  );

  if (norm.mode === 'EXTRANJERO' && norm.direction === 'RECIBIDO' && norm.emisorNombre) {
    const existingTp = db
      .query(
        "SELECT id FROM third_parties WHERE company_id = ? AND rfc = ? AND COALESCE(id_fiscal, '') = ? AND nombre = ?"
      )
      .get(company.id, norm.emisorRfc, norm.taxId || '', norm.emisorNombre) as { id: string } | null;
    if (!existingTp) {
      db.prepare(`
        INSERT OR IGNORE INTO third_parties (
          id, company_id, rfc, nombre, rol, cuenta_operacion_code, cuenta_contrapartida_code,
          tipo_tercero_diot, tipo_operacion_diot, tasa_iva_default, estatus_69b,
          id_fiscal, pais, deductible_pct, updated_at
        ) VALUES (?, ?, ?, ?, 'PROVEEDOR', '601-01-003', '201-01-099', '05', ?, 0, 'LIMPIO', ?, ?, ?, ?)
      `).run(
        `tp_${crypto.randomUUID().slice(0, 10)}`,
        company.id,
        norm.emisorRfc,
        norm.emisorNombre,
        norm.tipoOperacionDiot,
        norm.taxId || null,
        norm.country || null,
        norm.deductiblePct,
        new Date().toISOString()
      );
    }
  }

  const created = getCfdiById(id);
  assertAccountingInvariant(created !== null, 'CFDI_INSERT_FAILED', 'No se pudo registrar el comprobante extranjero.');
  return created;
}

export function batchUploadCfdiXmlStrings(
  company: Company,
  xmlList: readonly string[]
): {
  uploaded: CfdiDocument[];
  skippedDuplicates: number;
  skippedLocked: number;
  rejectedForeign: number;
  rejectedErrors: string[];
} {
  const uploaded: CfdiDocument[] = [];
  let skippedDuplicates = 0;
  let skippedLocked = 0;
  let rejectedForeign = 0;
  const rejectedErrors: string[] = [];
  const checkExistingStmt = db.prepare('SELECT id FROM cfdi_documents WHERE company_id = ? AND uuid = ?');

  for (const chunk of chunkArray([...xmlList], 200)) {
    const tx = db.transaction(() => {
      for (const xmlRaw of chunk) {
        if (!xmlRaw) continue;
        try {
          const parsed = parseCfdiXmlString(xmlRaw, { requireStamp: true });
          if (!isCfdiBelongingToCompany(parsed, company.rfc)) {
            rejectedForeign += 1;
            rejectedErrors.push(`RFC ajeno (${parsed.emisorRfc} → ${parsed.receptorRfc}) para UUID ${parsed.uuid}`);
            continue;
          }
          const dup = checkExistingStmt.get(company.id, parsed.uuid) as { id: string } | null;
          if (dup) {
            skippedDuplicates += 1;
            continue;
          }
          uploaded.push(insertParsedCfdiRecord(company, parsed));
        } catch (err) {
          if (err instanceof AccountingInvariantError && err.code === 'PERIOD_LOCKED') {
            skippedLocked += 1;
          } else {
            rejectedErrors.push(err instanceof Error ? err.message : String(err));
          }
        }
      }
    });
    tx();
  }
  return { uploaded, skippedDuplicates, skippedLocked, rejectedForeign, rejectedErrors };
}
