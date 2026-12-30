import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import { computeFiscalWorkpaperFromTrialBalance } from '../../shared/accounting-engine';
import { applyInpcFiscalLossesIfUnset, buildPersistableTaxParams, carryforwardCutoff, mapTaxParamRow, resolveDynamicTaxParameters } from '../../shared/engine/fiscal-params-carryforward.helper';
import type { TaxParametersRecord } from '../../shared/types';
import { getCompanyById } from './companies.repo';
import { getCfdiDocuments } from './cfdi.repo';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getPolizas } from './polizas.repo';
import { getThirdPartiesByCompany } from './third-parties.repo';
import { listCustomInpcEntriesSqlite } from './fixed-assets-inpc.repo';
import { getFiscalLossesForWorkpaper, getYtd113IsrCharges, getYtdBank113IsrCharges, getYtdSuaIsnPaidCharges, upsertSqliteTaxParamsRow } from './fiscal-ytd113.repo';
import { computeTrialBalance } from './trial-balance.repo';

type TaxParamRow = {
  company_id: string;
  ejercicio: number;
  periodo?: number;
  coeficiente_utilidad: number;
  perdidas_fiscales_pendientes: number;
  pagos_provisionales_anteriores: number;
  saldo_favor_iva_anterior: number;
  tipo_cambio_dof_cierre: number;
  ptu_pagada_ejercicio?: number;
  override_pagos_anteriores?: number | boolean | null;
  override_saldo_favor_iva?: number | boolean | null;
  override_perdidas_fiscales?: number | boolean | null;
  iva_retenido_enterado_mes_anterior?: number | null;
  override_iva_retenido_enterado?: number | boolean | null;
};

function loadTaxParamMap(companyId: string, ejercicio: number, periodo: number): Map<number, TaxParametersRecord> {
  const rows = db
    .query<TaxParamRow, [string, number, number]>('SELECT * FROM tax_parameters WHERE company_id = ? AND ejercicio = ? AND periodo <= ? ORDER BY periodo ASC')
    .all(companyId, ejercicio, Math.max(0, periodo));
  const byPeriod = new Map<number, TaxParametersRecord>();
  for (const r of rows) {
    const p = Number(r.periodo ?? 0);
    const mapped = mapTaxParamRow(companyId, ejercicio, p, r);
    // SQLite anterior a la columna de override deducía la selección a partir del importe.
    if (!('override_perdidas_fiscales' in r)) {
      mapped.overridePerdidasFiscales = Math.round(mapped.perdidasFiscalesPendientes * 100) > 0;
    }
    byPeriod.set(p, mapped);
  }
  const verifiedIva: TaxParametersRecord['verifiedIva'] = {};
  const entries = db.query<{target: number; payload: string}, [string, number, number]>(
    'SELECT target,payload FROM fiscal_evidence WHERE company_id=? AND target BETWEEN ? AND ? ORDER BY seq DESC'
  ).all(companyId, ejercicio * 100 + 1, ejercicio * 100 + Math.min(periodo,12));
  for (const row of entries) {
    const { credit, expense } = JSON.parse(row.payload);
    verifiedIva[row.target % 100] ??= { credit, expense };
  }
  byPeriod.set(0, { ...(byPeriod.get(0) ?? mapTaxParamRow(companyId, ejercicio, 0)), verifiedIva });
  return byPeriod;
}

function resolveTaxParamsFromMap(
  companyId: string,
  ejercicio: number,
  periodo: number,
  byPeriod: ReadonlyMap<number, TaxParametersRecord>,
  userId?: string | null,
  userEmail?: string | null
): TaxParametersRecord {
  const fallback0 = byPeriod.get(0) ?? mapTaxParamRow(companyId, ejercicio, 0, null);
  const base = { periodo, byPeriod, fallback0 };
  if (periodo <= 1) return resolveDynamicTaxParameters(base);
  const company = getCompanyById(companyId, userId, userEmail);
  if (!company) return resolveDynamicTaxParameters(base);
  const cfdis = getCfdiDocuments(company.id);
  const hasPols = db.query(
    'SELECT 1 as found FROM polizas WHERE company_id = ? AND ejercicio = ? AND periodo >= 1 AND periodo <= ? LIMIT 1'
  ).get(company.id, ejercicio, carryforwardCutoff(periodo));
  if (!cfdis.length && !hasPols) return resolveDynamicTaxParameters(base);

  const rules = listAccountingRulesRepo(company.id);
  const thirdParties = getThirdPartiesByCompany(company.id);
  const fixedAssets = db.query<FixedAssetDbRow, [string]>(
    'SELECT * FROM fixed_assets WHERE company_id = ?'
  ).all(company.id).map(mapFixedAssetRow);
  const customInpcEntries = listCustomInpcEntriesSqlite(company.id);
  const losses = getFiscalLossesForWorkpaper(company.id);
  return resolveDynamicTaxParameters({
    ...base,
    computeMonthWp: (m, monthParams) =>
      computeFiscalWorkpaperFromTrialBalance({
        company,
        ejercicio,
        periodo: m,
        parameters: applyInpcFiscalLossesIfUnset(monthParams, losses, ejercicio, m, customInpcEntries),
        trialBalance: computeTrialBalance(company.id, ejercicio, m),
        cfdis,
        rules,
        thirdParties,
        fixedAssets,
        customInpcEntries,
        ytdIsrRetenidoCharges: getYtd113IsrCharges(company.id, ejercicio, m),
        ytdBankIsrRetenidoCharges: getYtdBank113IsrCharges(company.id, ejercicio, m),
        ytdSuaIsnPaidCharges: getYtdSuaIsnPaidCharges(company.id, ejercicio, m),
        periodPolizas: getPolizas(company.id, ejercicio, m)
      })
  });
}

export function getTaxParameters(
  companyId: string,
  ejercicio: number,
  periodo = 0,
  userId?: string | null,
  userEmail?: string | null
): TaxParametersRecord {
  const byPeriod = loadTaxParamMap(companyId, ejercicio, periodo);
  return resolveTaxParamsFromMap(companyId, ejercicio, periodo, byPeriod, userId, userEmail);
}

export function saveTaxParameters(
  companyId: string,
  ejercicio: number,
  input: Partial<Omit<TaxParametersRecord, 'companyId' | 'ejercicio'>>,
  userId?: string | null,
  userEmail?: string | null
): TaxParametersRecord {
  const periodo = input.periodo ?? 0;
  if (periodo > 0) {
    assertPeriodOpen(companyId, ejercicio, periodo);
  } else {
    for (let p = 1; p <= 13; p += 1) {
      assertPeriodOpen(companyId, ejercicio, p);
    }
  }
  const byPeriod = loadTaxParamMap(companyId, ejercicio, periodo);
  const withoutTarget = new Map(byPeriod);
  if (periodo > 1) withoutTarget.delete(periodo);
  const autoCarried = resolveTaxParamsFromMap(companyId, ejercicio, periodo, withoutTarget, userId, userEmail);
  const next = buildPersistableTaxParams({
    companyId,
    ejercicio,
    targetPeriod: periodo,
    input,
    autoCarried,
    existingSaved: byPeriod.get(periodo)
  });

  upsertSqliteTaxParamsRow(next, periodo);
  const taxCols = db.query<{ name: string }, []>('PRAGMA table_info(tax_parameters)').all();
  if (taxCols.some((c) => c.name === 'override_perdidas_fiscales')) {
    db.prepare(
      'UPDATE tax_parameters SET override_perdidas_fiscales = ? WHERE company_id = ? AND ejercicio = ? AND periodo = ?'
    ).run(next.overridePerdidasFiscales ? 1 : 0, next.companyId, next.ejercicio, periodo);
  }
  return getTaxParameters(companyId, ejercicio, periodo, userId, userEmail);
}
