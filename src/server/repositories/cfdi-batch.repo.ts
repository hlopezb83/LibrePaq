import { db } from '../connection';
import {
  AccountingInvariantError,
  assertAccountingInvariant,
  buildAutoPolizaPlan,
  validateDoubleEntryMovements,
  type AutoPolizaOverrides
} from '../../shared/accounting-engine';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import {
  normalizeForeignNoCfdiRecord,
  type ForeignNoCfdiPayload
} from '../../shared/cfdi-xml-foreign';
import {
  buildConcentratedBatchGroups,
  getCfdiAccountingDate,
  getCfdiCounterpartyRfc,
  type BatchPreparedCfdiPlan
} from '../../shared/engine/auto-poliza-batch';
import { clampDeductiblePct } from '../../shared/engine/auto-poliza-deductible';
import {
  buildRelatedCfdiOverridesFromRows,
  type RelatedCfdiDbRowLike
} from '../../shared/engine/auto-poliza-related';
import {
  assertRelatedCfdiAllowedForPoliza,
  type RelatedCfdiGuardOverrides
} from '../../shared/engine/auto-poliza-related-guard';
import { chunkArray } from '../../shared/array-utils';
import { parseCalendarDate } from '../../shared/date-utils';
import { isCfdiBelongingToCompany } from '../../shared/xml-utils';
import type { CfdiDocument, Company, Poliza } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import {
  generateAutoPolizaFromCfdiId,
  getCfdiById,
  insertParsedCfdiRecord
} from './cfdi.repo';
import { getCompanyById } from './companies.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getPolizaById, insertMovementStmt, insertPolizaStmt, maxFolioQuery } from './polizas.repo';
import {
  assertLocalCfdi69BAllowed,
  resolveLocalThirdPartyForCfdi,
  stripUndefinedAutoPolizaOverrides
} from './cfdi-repo-helpers';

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

export function batchGenerateAutoPolizasFromCfdiIds(
  cfdiIdsRaw: readonly string[],
  overrides?: AutoPolizaOverrides,
  actor?: { userId?: string | null; userEmail?: string | null }
): {
  createdPolizas: Poliza[];
  count: number;
  created: number;
  skipped: number;
  failed: number;
  failedCount: number;
  errors: Array<{ cfdiId: string; error: string }>;
} {
  // P2-01: deduplicar IDs (evita CFDI_CONCURRENT_CLAIM y partidas duplicadas en pólizas concentradas).
  const cfdiIds = Array.from(new Set(cfdiIdsRaw.filter((id) => typeof id === 'string' && id.length > 0)));
  const createdPolizas: Poliza[] = [];
  let skipped = 0;
  const errors: Array<{ cfdiId: string; error: string }> = [];
  const groupingMode = overrides?.groupingMode ?? 'PER_CFDI';

  if (groupingMode === 'PER_CFDI') {
    for (const chunk of chunkArray([...cfdiIds], 100)) {
      const tx = db.transaction(() => {
        for (const id of chunk) {
          if (!id) continue;
          const cfdi = getCfdiById(id);
          if (!cfdi || cfdi.polizaId) {
            skipped += 1;
            continue;
          }
          try {
            createdPolizas.push(generateAutoPolizaFromCfdiId(id, overrides, actor));
          } catch (err) {
            errors.push({ cfdiId: id, error: err instanceof Error ? err.message : String(err) });
          }
        }
      });
      tx();
    }
    return {
      createdPolizas,
      count: createdPolizas.length,
      created: createdPolizas.length,
      skipped,
      failed: errors.length,
      failedCount: errors.length,
      errors
    };
  }

  const preparedByCompany = new Map<string, BatchPreparedCfdiPlan[]>();
  const effectiveDedByCfdiId = new Map<string, number>();
  const cleanOverrides = stripUndefinedAutoPolizaOverrides(overrides);
  for (const id of cfdiIds) {
    if (!id) continue;
    const cfdi = getCfdiById(id);
    if (!cfdi || cfdi.polizaId) {
      skipped += 1;
      continue;
    }
    try {
      const company = getCompanyById(cfdi.companyId, actor?.userId, actor?.userEmail);
      assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
      const rfc = getCfdiCounterpartyRfc(cfdi);
      const thirdParty = resolveLocalThirdPartyForCfdi(company.id, cfdi);
      const effTp = overrides?.thirdParty ?? thirdParty;
      assertLocalCfdi69BAllowed(cfdi, thirdParty, overrides);
      const accountingDate = getCfdiAccountingDate(cfdi);
      const { year, month: period } = parseCalendarDate(accountingDate, company.currentYear, company.currentPeriod);
      assertPeriodOpen(company.id, year, period);
      const accounts = getAccounts(company.id);
      const rules = overrides?.rules ?? listAccountingRulesRepo(company.id);
      let derivedRelated: Partial<AutoPolizaOverrides> = {};
      if (cfdi.tipoComprobante === 'P' || cfdi.tipoComprobante === 'E') {
        const relUuids = Array.from(new Set([...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])].map((u) => u.trim().toUpperCase()).filter(Boolean)));
        if (relUuids.length > 0) {
          const ph = relUuids.map(() => '?').join(',');
          const relRows = db.query(`SELECT uuid, status_sat, moneda, tipo_cambio, metodo_pago, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, concepto_principal, clave_prod_serv, emisor_nombre, uso_cfdi, deductible_pct, xml_raw FROM cfdi_documents WHERE company_id = ? AND UPPER(uuid) IN (${ph})`).all(company.id, ...relUuids) as RelatedCfdiDbRowLike[];
          const appliedRows = db.query(`SELECT uuid, tipo_comprobante, status_sat, moneda, tipo_cambio, total, uuid_relacionado, related_docs FROM cfdi_documents WHERE company_id = ? AND tipo_comprobante IN ('P', 'E') AND UPPER(COALESCE(status_sat, 'VIGENTE')) != 'CANCELADO' AND UPPER(uuid) != ?`).all(company.id, cfdi.uuid.trim().toUpperCase()) as RelatedCfdiDbRowLike[];
          derivedRelated = buildRelatedCfdiOverridesFromRows(relRows, cfdi.tipoComprobante, relUuids.length, appliedRows);
          const anyRelCancelled = relRows.some((r) => String((r as { status_sat?: string }).status_sat ?? '').toUpperCase() === 'CANCELADO');
          assertRelatedCfdiAllowedForPoliza(
            cfdi,
            { ...(derivedRelated as RelatedCfdiGuardOverrides), ...(anyRelCancelled ? { relatedStatusSat: 'CANCELADO' } : {}) },
            overrides as { allowOverAppliedCredit?: boolean }
          );
        }
      }
      const plan = buildAutoPolizaPlan(cfdi, accounts, { ...derivedRelated, ...cleanOverrides, rules, thirdParty: effTp });
      validateDoubleEntryMovements(plan.movements, new Map(accounts.map((a) => [a.id, a])));
      if (cfdi.tipoComprobante === 'I' || cfdi.tipoComprobante === 'E') {
        const isGastoSinCfdi = Boolean(cfdi.isForeignNoCfdi && cfdi.emisorRfc.trim().toUpperCase() === 'XAXX010101000');
        effectiveDedByCfdiId.set(
          cfdi.id,
          clampDeductiblePct(
            overrides?.deductiblePct ??
              (isGastoSinCfdi ? cfdi.deductiblePct ?? 0 : derivedRelated.deductiblePct ?? plan.matchedRule?.deductiblePct ?? cfdi.deductiblePct)
          )
        );
      }
      const list = preparedByCompany.get(company.id) ?? [];
      list.push({ cfdi, plan, accountingDate, year, period, counterpartyRfc: rfc });
      preparedByCompany.set(company.id, list);
    } catch (err) {
      errors.push({ cfdiId: id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  for (const [companyId, items] of preparedByCompany.entries()) {
    const groups = buildConcentratedBatchGroups(items, groupingMode);
    for (const grp of groups) {
      try {
        const polizaId = `pol_${crypto.randomUUID().slice(0, 8)}`;
        const now = new Date().toISOString();
        const tx = db.transaction(() => {
          const maxRow = maxFolioQuery.get(companyId, grp.polizaType, grp.year, grp.period) as { max_folio: number } | null;
          const nextFolio = (maxRow?.max_folio ?? 0) + 1;
          insertPolizaStmt.run(polizaId, companyId, grp.polizaType, nextFolio, grp.accountingDate, grp.year, grp.period, grp.concepto, grp.primaryUuid || null, 'ADD_AUTO', now);
          const overrideSegmentId =
            typeof (overrides as { businessSegmentId?: string | null } | undefined)?.businessSegmentId === 'string'
              ? (overrides as { businessSegmentId?: string | null }).businessSegmentId?.trim() || null
              : null;
          grp.movements.forEach((m, idx) => {
            const movSegmentId =
              (m as { businessSegmentId?: string | null }).businessSegmentId?.trim() || overrideSegmentId;
            const mFx = m as { cargoMe?: number | null; abonoMe?: number | null; tipoCambio?: number | null };
            insertMovementStmt.run(
              `${polizaId}_m${idx + 1}`, polizaId, m.accountId, m.accountCode, m.accountName,
              m.referencia, m.concepto, m.cargo, m.abono, m.cfdiUuid,
              null, null, null, null, null, null, null, null, movSegmentId ?? null,
              mFx.cargoMe ?? null, mFx.abonoMe ?? null, mFx.tipoCambio ?? null
            );
          });
          const cfdiPh = grp.cfdiIds.map(() => '?').join(',');
          const claimRes = db
            .prepare(`UPDATE cfdi_documents SET poliza_id = ? WHERE id IN (${cfdiPh}) AND poliza_id IS NULL`)
            .run(polizaId, ...grp.cfdiIds);
          assertAccountingInvariant(
            claimRes.changes === grp.cfdiIds.length,
            'CFDI_CONCURRENT_CLAIM',
            'Uno o más CFDIs del lote ya fueron contabilizados concurrentemente.'
          );
          const dedStmt = db.prepare('UPDATE cfdi_documents SET deductible_pct = ? WHERE id = ? AND poliza_id = ?');
          for (const cid of grp.cfdiIds) {
            const pct = effectiveDedByCfdiId.get(cid);
            if (pct !== undefined) dedStmt.run(pct, cid, polizaId);
          }
          const insLink = db.prepare('INSERT OR IGNORE INTO poliza_cfdis (id, company_id, poliza_id, cfdi_uuid) VALUES (?, ?, ?, ?)');
          for (const u of grp.cfdiUuids) {
            insLink.run(`pc_${crypto.randomUUID().slice(0, 12)}`, companyId, polizaId, u);
          }
        });
        tx();
        const pol = getPolizaById(polizaId);
        if (pol) createdPolizas.push(pol);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        for (const cid of grp.cfdiIds) errors.push({ cfdiId: cid, error: msg });
      }
    }
  }

  return {
    createdPolizas,
    count: createdPolizas.length,
    created: createdPolizas.length,
    skipped,
    failed: errors.length,
    failedCount: errors.length,
    errors
  };
}
