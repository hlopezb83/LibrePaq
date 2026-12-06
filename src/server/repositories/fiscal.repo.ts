import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import {
  assertAccountingInvariant,
  computeCxcCxpAging,
  computeFiscalWorkpaperFromTrialBalance
} from '../../shared/accounting-engine';
import {
  applyInpcFiscalLossesIfUnset,
  buildPersistableTaxParams,
  resolveDynamicTaxParametersSync
} from '../../shared/engine/fiscal-params-carryforward.helper';
import { computeDiotReportData } from '../../shared/engine/diot.engine';
import { normalizeRfc69BKey } from '../../shared/sat-69b';
import { querySatCfdiStatusSoap } from '../sat-soap';
import type {
  CxcCxpAgingResponse,
  DiotReportResponse,
  FiscalWorkpaperResponse,
  SatBatchVerifyResult,
  TaxParametersRecord
} from '../../shared/types';
import { getCompanyById } from './companies.repo';
import { getCfdiById, getCfdiDocuments } from './cfdi.repo';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getPolizas } from './polizas.repo';
import { getThirdPartiesByCompany } from './third-parties.repo';
import { listCustomInpcEntriesSqlite } from './fixed-assets-inpc.repo';
import {
  getFiscalLossesForWorkpaper,
  getYtd113IsrCharges,
  getYtdBank113IsrCharges,
  getYtdSuaIsnPaidCharges,
  upsertSqliteTaxParamsRow
} from './fiscal-ytd113.repo';
import { computeTrialBalance } from './trial-balance.repo';

export {
  getFixedAssetsResponse,
  createFixedAssetRecord,
  deleteFixedAssetRecord,
  generateMonthlyDepreciationPoliza
} from './fixed-assets.repo';

export function getDiotReport(
  companyId: string,
  ejercicio: number,
  periodo: number,
  userId?: string | null,
  userEmail?: string | null
): DiotReportResponse {
  const company = getCompanyById(companyId, userId, userEmail);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
  const cfdis = getCfdiDocuments(company.id);
  const trialBalance = computeTrialBalance(company.id, ejercicio, periodo);
  const thirdParties = getThirdPartiesByCompany(company.id);
  const periodPolizas = getPolizas(company.id, ejercicio, periodo);
  return computeDiotReportData({
    company, ejercicio, periodo, cfdis,
    polizaIdsInPeriod: new Set(periodPolizas.map((p) => p.id)),
    trialBalance, thirdParties, periodPolizas
  });
}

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

function mapTaxParamRow(companyId: string, ejercicio: number, periodo: number, row?: TaxParamRow | null): TaxParametersRecord {
  const perdidas = Number(row?.perdidas_fiscales_pendientes ?? 0);
  const hasOverridePerdidasCol = Boolean(row && 'override_perdidas_fiscales' in row);
  return {
    companyId,
    ejercicio,
    periodo,
    coeficienteUtilidad: Number(row?.coeficiente_utilidad ?? 0),
    perdidasFiscalesPendientes: perdidas,
    pagosProvisionalesAnteriores: Number(row?.pagos_provisionales_anteriores ?? 0),
    saldoFavorIvaAnterior: Number(row?.saldo_favor_iva_anterior ?? 0),
    tipoCambioDofCierre: Number(row?.tipo_cambio_dof_cierre ?? 0),
    ptuPagadaEjercicio: Number(row?.ptu_pagada_ejercicio ?? 0),
    overridePagosAnteriores: Boolean(row?.override_pagos_anteriores),
    overrideSaldoFavorIva: Boolean(row?.override_saldo_favor_iva),
    overridePerdidasFiscales: hasOverridePerdidasCol
      ? Boolean(row?.override_perdidas_fiscales)
      : Math.round(perdidas * 100) > 0,
    ivaRetenidoEnteradoMesAnterior: Number(row?.iva_retenido_enterado_mes_anterior ?? 0),
    overrideIvaRetenidoEnterado: Boolean(row?.override_iva_retenido_enterado)
  };
}

function loadTaxParamMap(companyId: string, ejercicio: number, periodo: number): Map<number, TaxParametersRecord> {
  const rows = db
    .query('SELECT * FROM tax_parameters WHERE company_id = ? AND ejercicio = ? AND periodo <= ? ORDER BY periodo ASC')
    .all(companyId, ejercicio, Math.max(0, periodo)) as TaxParamRow[];
  const byPeriod = new Map<number, TaxParametersRecord>();
  for (const r of rows) {
    const p = Number(r.periodo ?? 0);
    byPeriod.set(p, mapTaxParamRow(companyId, ejercicio, p, r));
  }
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
  if (periodo <= 1) return resolveDynamicTaxParametersSync({ periodo, byPeriod, fallback0, hasActivity: false, computeMonthWp: () => { throw new Error('unused'); } });
  const cutoff = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo - 1));
  const company = getCompanyById(companyId, userId, userEmail);
  const cfdis = company ? getCfdiDocuments(company.id) : [];
  const hasPols = Boolean(company && db.query('SELECT 1 as found FROM polizas WHERE company_id = ? AND ejercicio = ? AND periodo >= 1 AND periodo <= ? LIMIT 1').get(company.id, ejercicio, cutoff));
  const hasActivity = Boolean(company && (cfdis.length > 0 || hasPols));
  const rules = hasActivity ? listAccountingRulesRepo(company!.id) : [];
  const thirdParties = hasActivity ? getThirdPartiesByCompany(company!.id) : [];
  const fixedAssets = hasActivity
    ? (db.query('SELECT * FROM fixed_assets WHERE company_id = ?').all(company!.id) as FixedAssetDbRow[]).map(mapFixedAssetRow)
    : [];
  const customInpcEntries = hasActivity ? listCustomInpcEntriesSqlite(company!.id) : [];
  const losses = hasActivity ? getFiscalLossesForWorkpaper(company!.id) : [];
  return resolveDynamicTaxParametersSync({
    periodo,
    byPeriod,
    fallback0,
    hasActivity,
    computeMonthWp: (m, monthParams) =>
      computeFiscalWorkpaperFromTrialBalance({
        company: company!,
        ejercicio,
        periodo: m,
        parameters: applyInpcFiscalLossesIfUnset(monthParams, losses, ejercicio, m, customInpcEntries),
        trialBalance: computeTrialBalance(company!.id, ejercicio, m),
        cfdis,
        rules,
        thirdParties,
        fixedAssets,
        customInpcEntries,
        ytdIsrRetenidoCharges: getYtd113IsrCharges(company!.id, ejercicio, m),
        ytdBankIsrRetenidoCharges: getYtdBank113IsrCharges(company!.id, ejercicio, m),
        ytdSuaIsnPaidCharges: getYtdSuaIsnPaidCharges(company!.id, ejercicio, m),
        periodPolizas: getPolizas(company!.id, ejercicio, m)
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
  const taxCols = db.query('PRAGMA table_info(tax_parameters)').all() as Array<{ name: string }>;
  if (taxCols.some((c) => c.name === 'override_perdidas_fiscales')) {
    db.prepare(
      'UPDATE tax_parameters SET override_perdidas_fiscales = ? WHERE company_id = ? AND ejercicio = ? AND periodo = ?'
    ).run(next.overridePerdidasFiscales ? 1 : 0, next.companyId, next.ejercicio, periodo);
  }
  return getTaxParameters(companyId, ejercicio, periodo, userId, userEmail);
}

export function getFiscalWorkpaperReport(
  companyId: string,
  ejercicio: number,
  periodo: number,
  userId?: string | null,
  userEmail?: string | null
): FiscalWorkpaperResponse {
  const company = getCompanyById(companyId, userId, userEmail);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const customInpcEntries = listCustomInpcEntriesSqlite(company.id);
  const rawParameters = getTaxParameters(company.id, ejercicio, periodo, userId, userEmail);
  const parameters = applyInpcFiscalLossesIfUnset(
    rawParameters, getFiscalLossesForWorkpaper(company.id), ejercicio, periodo, customInpcEntries
  );
  const trialBalance = computeTrialBalance(company.id, ejercicio, periodo);
  const cfdis = getCfdiDocuments(company.id);
  const rules = listAccountingRulesRepo(company.id);
  const thirdParties = getThirdPartiesByCompany(company.id);
  const periodPolizas = getPolizas(company.id, ejercicio, periodo);
  const fixedAssets = (
    db.query('SELECT * FROM fixed_assets WHERE company_id = ?').all(company.id) as FixedAssetDbRow[]
  ).map(mapFixedAssetRow);
  const cutoffPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const ytdIsrRetenidoCharges = getYtd113IsrCharges(company.id, ejercicio, cutoffPeriod);
  const ytdBankIsrRetenidoCharges = getYtdBank113IsrCharges(company.id, ejercicio, cutoffPeriod);
  const ytdSuaIsnPaidCharges = getYtdSuaIsnPaidCharges(company.id, ejercicio, cutoffPeriod);

  return computeFiscalWorkpaperFromTrialBalance({
    company, ejercicio, periodo, parameters, trialBalance, cfdis, rules, thirdParties,
    fixedAssets, customInpcEntries,
    ytdIsrRetenidoCharges, ytdBankIsrRetenidoCharges, ytdSuaIsnPaidCharges, periodPolizas
  });
}

export function getCxcCxpAgingRepo(
  companyId: string,
  asOfIso?: string,
  userId?: string | null,
  userEmail?: string | null
): CxcCxpAgingResponse {
  const company = getCompanyById(companyId, userId, userEmail);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
  const cfdis = getCfdiDocuments(company.id);
  return computeCxcCxpAging({ companyId: company.id, cfdis, asOfIso });
}

export async function verifyCfdisSatBatchRepo(
  companyId: string,
  cfdiIds: string[],
  userId?: string | null,
  userEmail?: string | null
): Promise<SatBatchVerifyResult> {
  const company = getCompanyById(companyId, userId, userEmail);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const uniqueIds = Array.from(
    new Set(cfdiIds.map((id) => String(id || '').trim()).filter(Boolean))
  );

  if (uniqueIds.length === 0) {
    return { checkedCount: 0, updatedCount: 0, cancelledWithPolizaCount: 0, items: [] };
  }

  const targets = uniqueIds
    .map((id) => getCfdiById(id))
    .filter((c): c is NonNullable<typeof c> => c !== null && c.companyId === company.id);

  const items: SatBatchVerifyResult['items'] = [];
  let updatedCount = 0;
  const updateStmt = db.prepare(
    'UPDATE cfdi_documents SET status_sat = ?, validacion_efos = ?, es_cancelable = ?, estatus_cancelacion = ? WHERE id = ? AND company_id = ?'
  );
  const efosStmt = db.query('SELECT situacion FROM sat_efos_69b WHERE rfc = ?');

  for (let batchStart = 0; batchStart < targets.length; batchStart += 50) {
    const batchTargets = targets.slice(batchStart, batchStart + 50);
    for (let i = 0; i < batchTargets.length; i += 5) {
      const chunk = batchTargets.slice(i, i + 5);
      const chunkResults = await Promise.all(
        chunk.map(async (cfdi) => {
          const res = await querySatCfdiStatusSoap({
            rfcEmisor: cfdi.emisorRfc,
            rfcReceptor: cfdi.receptorRfc,
            total: cfdi.total,
            uuid: cfdi.uuid,
            tipoComprobante: cfdi.tipoComprobante,
            xmlRaw: cfdi.xmlRaw,
            currentStatus: cfdi.statusSat,
            isForeignNoCfdi: cfdi.isForeignNoCfdi
          });

          let validacionEfos: string = res.validacionEfos;
          if (validacionEfos !== '100_PRESUNTO_O_DEFINITIVO_69B') {
            const efosRow = efosStmt.get(normalizeRfc69BKey(cfdi.emisorRfc)) as {
              situacion?: string;
            } | null;
            const sit = String(efosRow?.situacion || '').toUpperCase();
            if (sit.includes('PRESUNTO') || sit.includes('DEFINITIV')) {
              validacionEfos = '100_PRESUNTO_O_DEFINITIVO_69B';
            }
          }

          if (res.modoConsulta === 'SAT_LIVE') {
            updateStmt.run(res.estadoSat, validacionEfos, res.esCancelable, res.estatusCancelacion, cfdi.id, company.id);
            updatedCount += 1;
          }

          const hadPoliza = Boolean(cfdi.polizaId);
          const statusSat = res.estadoSat;
          return {
            cfdiId: cfdi.id,
            uuid: cfdi.uuid,
            statusSat,
            hadPoliza,
            cancelledWithPoliza: statusSat === 'CANCELADO' && hadPoliza,
            validacionEfos
          };
        })
      );
      items.push(...chunkResults);
    }
  }

  return {
    checkedCount: items.length,
    updatedCount,
    cancelledWithPolizaCount: items.filter((item) => item.cancelledWithPoliza).length,
    items
  };
}
