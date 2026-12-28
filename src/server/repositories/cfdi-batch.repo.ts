import { buildAddPosting } from '../../shared/engine/add-posting';
import { db } from '../connection';
import { assertAccountingInvariant, validateDoubleEntryMovements, type AutoPolizaOverrides } from '../../shared/accounting-engine';
import { buildConcentratedBatchGroups, getCfdiAccountingDate, getCfdiCounterpartyRfc, type BatchPreparedCfdiPlan } from '../../shared/engine/auto-poliza-batch';
import { clampDeductiblePct } from '../../shared/engine/auto-poliza-deductible';
import { buildRelatedCfdiOverridesFromRows, type RelatedCfdiDbRowLike } from '../../shared/engine/auto-poliza-related';
import { assertRelatedCfdiAllowedForPoliza, type RelatedCfdiGuardOverrides } from '../../shared/engine/auto-poliza-related-guard';
import { chunkArray } from '../../shared/array-utils';
import { parseCalendarDate } from '../../shared/date-utils';
import type { Poliza } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import { generateAutoPolizaFromCfdiId } from './cfdi-journal';
import { getCfdiById } from './cfdi-documents';
import { assertRepLinks, omittedRepIds } from './rep-sustitutos';
import { getCompanyById } from './companies.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getPolizaById } from './polizas-read';
import { insertMovementStmt, insertPolizaStmt, maxFolioQuery } from './polizas-statements';
import { assertLocalCfdi69BAllowed, resolveLocalThirdPartyForCfdi, stripUndefinedAutoPolizaOverrides } from './cfdi-repo-helpers';
export { insertForeignNoCfdiRecord, batchUploadCfdiXmlStrings } from './cfdi-batch-import';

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
  const unique = Array.from(new Set(cfdiIdsRaw.filter((id) => typeof id === 'string' && id.length > 0)));
  const omitted = omittedRepIds(unique);
  const cfdiIds = unique.filter(id => !omitted.has(id));
  const createdPolizas: Poliza[] = [];
  let skipped = unique.length - cfdiIds.length;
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
          const relRows = db.query<RelatedCfdiDbRowLike, [string, ...string[]]>(`SELECT uuid, status_sat, moneda, tipo_cambio, metodo_pago, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, concepto_principal, clave_prod_serv, emisor_nombre, uso_cfdi, deductible_pct, xml_raw FROM cfdi_documents WHERE company_id = ? AND UPPER(uuid) IN (${ph})`).all(company.id, ...relUuids);
          const appliedRows = db.query<RelatedCfdiDbRowLike, [string, string]>(`SELECT uuid, tipo_comprobante, status_sat, moneda, tipo_cambio, total, uuid_relacionado, related_docs,
          CASE WHEN tipo_comprobante = 'P' AND coalesce(trim(related_docs),'') IN ('','null','[]') THEN xml_raw END AS xml_raw
          FROM cfdi_documents WHERE company_id = ? AND tipo_comprobante IN ('P', 'E') AND UPPER(COALESCE(status_sat, 'VIGENTE')) != 'CANCELADO' AND UPPER(uuid) != ?`).all(company.id, cfdi.uuid.trim().toUpperCase());
          derivedRelated = buildRelatedCfdiOverridesFromRows(relRows, cfdi.tipoComprobante, relUuids.length, appliedRows);
          const anyRelCancelled = relRows.some((r) => String((r as { status_sat?: string }).status_sat ?? '').toUpperCase() === 'CANCELADO');
          assertRelatedCfdiAllowedForPoliza(
            cfdi,
            { ...(derivedRelated as RelatedCfdiGuardOverrides), ...(anyRelCancelled ? { relatedStatusSat: 'CANCELADO' } : {}) },
            overrides as { allowOverAppliedCredit?: boolean }
          );
        }
      }
      const plan = buildAddPosting(cfdi, accounts, { ...derivedRelated, ...cleanOverrides, rules, thirdParty: effTp });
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
          assertRepLinks(companyId, polizaId, grp.cfdiUuids);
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
