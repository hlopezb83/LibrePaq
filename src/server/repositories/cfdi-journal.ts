import { buildAddPosting } from '../../shared/engine/add-posting';
import { db } from '../connection';
import { assertAccountingInvariant, validateDoubleEntryMovements, type AutoPolizaOverrides } from '../../shared/accounting-engine';
import { buildRelatedCfdiOverridesFromRows, type RelatedCfdiDbRowLike } from '../../shared/engine/auto-poliza-related';
import { assertRelatedCfdiAllowedForPoliza, type RelatedCfdiGuardOverrides } from '../../shared/engine/auto-poliza-related-guard';
import { clampDeductiblePct } from '../../shared/engine/auto-poliza-deductible';
import { parseCalendarDate } from '../../shared/date-utils';
import type { Poliza } from '../../shared/types';
import { getCompanyById } from './companies.repo';
import { getAccounts } from './accounts.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getPolizaById } from './polizas-read';
import { insertMovementStmt, insertPolizaStmt, maxFolioQuery } from './polizas-statements';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import { assertLocalCfdi69BAllowed, resolveLocalThirdPartyForCfdi, stripUndefinedAutoPolizaOverrides } from './cfdi-repo-helpers';
import { getCfdiById } from './cfdi-documents';
import { assertRepLinks } from './rep-sustitutos';

/**
 * H-01, H-04, H-05:
 * Genera una póliza contable desde un CFDI usando el motor compartido `buildAddPosting`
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
        .query<RelatedCfdiDbRowLike, [string, ...string[]]>(
          `SELECT uuid, status_sat, moneda, tipo_cambio, metodo_pago, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, concepto_principal, clave_prod_serv, emisor_nombre, uso_cfdi, deductible_pct, xml_raw FROM cfdi_documents WHERE company_id = ? AND UPPER(uuid) IN (${ph})`
        )
        .all(company.id, ...relUuids);
      const appliedRows = db
        .query<RelatedCfdiDbRowLike, [string, string]>(`SELECT uuid, tipo_comprobante, status_sat, moneda, tipo_cambio, total, uuid_relacionado, related_docs,
          CASE WHEN tipo_comprobante = 'P' AND coalesce(trim(related_docs),'') IN ('','null','[]') THEN xml_raw END AS xml_raw
          FROM cfdi_documents WHERE company_id = ? AND tipo_comprobante IN ('P', 'E') AND UPPER(COALESCE(status_sat, 'VIGENTE')) != 'CANCELADO' AND UPPER(uuid) != ?`)
        .all(company.id, cfdi.uuid.trim().toUpperCase());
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
  const plan = buildAddPosting(cfdi, accounts, {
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
    if (cfdi.tipoComprobante === 'P') assertRepLinks(company.id, polizaId, [cfdi.uuid]);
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
