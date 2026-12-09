import { db } from '../connection';
import {
  assertAccountingInvariant,
  buildAutoPolizaPlan,
  validateDoubleEntryMovements,
  type AutoPolizaOverrides
} from '../../shared/accounting-engine';
import {
  buildRelatedCfdiOverridesFromRows,
  type RelatedCfdiDbRowLike
} from '../../shared/engine/auto-poliza-related';
import {
  assertRelatedCfdiAllowedForPoliza,
  type RelatedCfdiGuardOverrides
} from '../../shared/engine/auto-poliza-related-guard';
import type { ParsedCfdiPayload } from '../../shared/cfdi-xml';
import { clampDeductiblePct } from '../../shared/engine/auto-poliza-deductible';
import { parseCalendarDate } from '../../shared/date-utils';
import { isCfdiBelongingToCompany } from '../../shared/xml-utils';
import type { CfdiDocument, Company, Poliza } from '../../shared/types';
export { batchGenerateAutoPolizasFromCfdiIds, batchUploadCfdiXmlStrings } from './cfdi-batch.repo';
import { getCompanyById } from './companies.repo';
import { getAccounts } from './accounts.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getPolizaById, insertMovementStmt, insertPolizaStmt, maxFolioQuery } from './polizas.repo';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import {
  assertLocalCfdi69BAllowed,
  deleteCfdiRecordHelper,
  mapCfdiRowWithExtras,
  resolveLocalThirdPartyForCfdi,
  stripUndefinedAutoPolizaOverrides,
  type CfdiRowExtra
} from './cfdi-repo-helpers';

export function getCfdiDocuments(companyId: string, opts?: { includeXml?: boolean }): CfdiDocument[] {
  const projection = opts?.includeXml
    ? 'c.*'
    : `c.id, c.company_id, c.uuid, c.fecha, c.fecha_pago, c.tipo_comprobante, c.direction, c.serie, c.folio,
       c.emisor_rfc, c.emisor_nombre, c.receptor_rfc, c.receptor_nombre, c.concepto_principal,
       c.clave_prod_serv, c.moneda, c.tipo_cambio, c.subtotal, c.descuento, c.iva_trasladado,
       c.isr_retenido, c.iva_retenido, c.total, c.metodo_pago, c.forma_pago, c.uso_cfdi,
       c.uuid_relacionado, c.status_sat, c.validacion_efos, c.es_cancelable, c.estatus_cancelacion,
       c.poliza_id, c.deductible_pct, c.is_foreign_no_cfdi, c.tax_breakdown, c.related_docs,
       c.exportacion, c.informacion_global, c.carta_porte, c.tipo_cambio_invalido,
       CASE WHEN c.tipo_comprobante = 'N' OR (c.tipo_comprobante = 'P' AND (c.fecha_pago IS NULL OR c.fecha_pago = '')) THEN c.xml_raw ELSE '' END as xml_raw`;

  const rows = db
    .query(`
      SELECT ${projection}, (p.tipo || '-' || p.folio) as poliza_folio
      FROM cfdi_documents c
      LEFT JOIN polizas p ON c.poliza_id = p.id
      WHERE c.company_id = ?
      ORDER BY c.fecha DESC, c.id DESC
    `)
    .all(companyId) as CfdiRowExtra[];

  return rows.map(mapCfdiRowWithExtras);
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

  const effectiveDate = parsed.fechaPago ?? parsed.fecha;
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
    parsed.fechaPago ?? null,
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

/**
 * H-01, H-04, H-05:
 * Genera una póliza contable desde un CFDI usando el motor compartido `buildAutoPolizaPlan`
 * y verificando invariantes de partida doble antes de insertar en SQLite.
 */
export function generateAutoPolizaFromCfdiId(
  cfdiId: string,
  overrides?: AutoPolizaOverrides,
  actor?: { userId?: string | null; userEmail?: string | null }
): Poliza {
  const cfdi = getCfdiById(cfdiId);
  assertAccountingInvariant(cfdi !== null, 'CFDI_NOT_FOUND', 'CFDI no encontrado en el ADD.');
  assertAccountingInvariant(
    !cfdi.polizaId,
    'CFDI_ALREADY_ACCOUNTED',
    'Este CFDI ya tiene una póliza contable asociada.'
  );

  const company = getCompanyById(cfdi.companyId, actor?.userId, actor?.userEmail);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const accountingDate =
    (cfdi.tipoComprobante === 'P' || cfdi.tipoComprobante === 'N') && cfdi.fechaPago
      ? cfdi.fechaPago
      : cfdi.fecha;
  const { year: cfdiYear, month: cfdiPeriod } = parseCalendarDate(
    accountingDate,
    company.currentYear,
    company.currentPeriod
  );

  assertPeriodOpen(company.id, cfdiYear, cfdiPeriod);

  const accounts = getAccounts(company.id);
  const accById = new Map(accounts.map((a) => [a.id, a]));

  // Fase 3: Consultar Padrón Fiscal por RFC (con desambiguación para XEXX010101000), Art. 69-B y reglas
  const thirdParty = resolveLocalThirdPartyForCfdi(company.id, cfdi);
  const effectiveThirdParty = overrides?.thirdParty ?? thirdParty;
  // 69-B: DEFINITIVO siempre bloquea; PRESUNTO solo con allowEfos69B; EMITIDO nunca.
  assertLocalCfdi69BAllowed(cfdi, thirdParty, overrides);
  const rules = overrides?.rules ?? listAccountingRulesRepo(company.id);

  let derivedRelated: Partial<AutoPolizaOverrides> = {};
  if (
    (cfdi.tipoComprobante === 'P' || cfdi.tipoComprobante === 'E') &&
    (!overrides?.relatedOriginalTipoCambioByUuid || !overrides?.relatedDocsMetaByUuid || overrides?.relatedIsPpd === undefined)
  ) {
    const relUuids = Array.from(
      new Set(
        [
          ...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []),
          ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])
        ]
          .map((u) => u.trim().toUpperCase())
          .filter(Boolean)
      )
    );
    if (relUuids.length > 0) {
      const ph = relUuids.map(() => '?').join(',');
      const relRows = db
        .query(
          `SELECT uuid, status_sat, moneda, tipo_cambio, metodo_pago, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, concepto_principal, clave_prod_serv, emisor_nombre, uso_cfdi, deductible_pct, xml_raw FROM cfdi_documents WHERE company_id = ? AND UPPER(uuid) IN (${ph})`
        )
        .all(company.id, ...relUuids) as RelatedCfdiDbRowLike[];
      const appliedRows = db
        .query(`SELECT uuid, tipo_comprobante, status_sat, moneda, tipo_cambio, total, uuid_relacionado, related_docs FROM cfdi_documents WHERE company_id = ? AND tipo_comprobante IN ('P', 'E') AND UPPER(COALESCE(status_sat, 'VIGENTE')) != 'CANCELADO' AND UPPER(uuid) != ?`)
        .all(company.id, cfdi.uuid.trim().toUpperCase()) as RelatedCfdiDbRowLike[];
      derivedRelated = buildRelatedCfdiOverridesFromRows(relRows, cfdi.tipoComprobante, relUuids.length, appliedRows);
      const anyRelCancelled = relRows.some((r) => String((r as { status_sat?: string }).status_sat ?? '').toUpperCase() === 'CANCELADO');
      assertRelatedCfdiAllowedForPoliza(
        cfdi,
        { ...(derivedRelated as RelatedCfdiGuardOverrides), ...(anyRelCancelled ? { relatedStatusSat: 'CANCELADO' } : {}) },
        overrides as { allowOverAppliedCredit?: boolean }
      );
    }
  }

  const cleanOverrides = stripUndefinedAutoPolizaOverrides(overrides);
  const plan = buildAutoPolizaPlan(cfdi, accounts, {
    ...derivedRelated,
    ...cleanOverrides,
    rules,
    thirdParty: effectiveThirdParty
  });
  validateDoubleEntryMovements(plan.movements, accById);

  const maxRow = maxFolioQuery.get(
    company.id,
    plan.polizaType,
    cfdiYear,
    cfdiPeriod
  ) as { max_folio: number } | null;
  const nextFolio = (maxRow?.max_folio ?? 0) + 1;
  const polizaId = `pol_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    insertPolizaStmt.run(
      polizaId,
      company.id,
      plan.polizaType,
      nextFolio,
      accountingDate,
      cfdiYear,
      cfdiPeriod,
      plan.polizaConcept,
      cfdi.uuid,
      'ADD_AUTO',
      now
    );

    const overrideSeg = (overrides as { businessSegmentId?: string | null } | undefined)?.businessSegmentId?.trim() || null;
    for (let idx = 0; idx < plan.movements.length; idx += 1) {
      const m = plan.movements[idx];
      if (!m) continue;
      const segId = (m as { businessSegmentId?: string | null }).businessSegmentId?.trim() || overrideSeg;
      insertMovementStmt.run(
        `${polizaId}_m${idx + 1}`, polizaId, m.accountId, m.accountCode, m.accountName,
        m.referencia, m.concepto, m.cargo, m.abono, cfdi.uuid,
        null, null, null, null, null, null, null, null, segId,
        m.cargoMe ?? null, m.abonoMe ?? null, m.tipoCambio ?? null
      );
    }

    const isGastoSinCfdi = Boolean(
      cfdi.isForeignNoCfdi && cfdi.emisorRfc.trim().toUpperCase() === 'XAXX010101000'
    );
    const persistedDed = clampDeductiblePct(
      overrides?.deductiblePct ??
        (isGastoSinCfdi
          ? cfdi.deductiblePct ?? 0
          : derivedRelated.deductiblePct ?? plan.matchedRule?.deductiblePct ?? cfdi.deductiblePct)
    );
    if (cfdi.tipoComprobante !== 'P') {
      const claimRes = db
        .prepare('UPDATE cfdi_documents SET poliza_id = ?, deductible_pct = ? WHERE id = ? AND poliza_id IS NULL')
        .run(polizaId, persistedDed, cfdi.id);
      assertAccountingInvariant(
        claimRes.changes === 1,
        'CFDI_CONCURRENT_CLAIM',
        'Este CFDI ya fue contabilizado concurrentemente por otra operación.'
      );
    } else {
      const claimRes = db
        .prepare('UPDATE cfdi_documents SET poliza_id = ? WHERE id = ? AND poliza_id IS NULL')
        .run(polizaId, cfdi.id);
      assertAccountingInvariant(
        claimRes.changes === 1,
        'CFDI_CONCURRENT_CLAIM',
        'Este CFDI ya fue contabilizado concurrentemente por otra operación.'
      );
    }
    db.prepare(
      'INSERT OR IGNORE INTO poliza_cfdis (id, company_id, poliza_id, cfdi_uuid) VALUES (?, ?, ?, ?)'
    ).run(`pc_${crypto.randomUUID().slice(0, 12)}`, company.id, polizaId, cfdi.uuid);
  });

  tx();

  const created = getPolizaById(polizaId);
  assertAccountingInvariant(created !== null, 'AUTO_POLIZA_READ_ERROR', 'No se pudo recuperar la póliza generada.');
  return created;
}
