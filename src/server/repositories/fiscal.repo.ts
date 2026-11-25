import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import {
  assertAccountingInvariant,
  computeCxcCxpAging,
  computeFiscalWorkpaperFromTrialBalance,
  fromCents,
  toCents
} from '../../shared/accounting-engine';
import {
  buildPersistableTaxParams,
  resolveDynamicTaxParametersSync
} from '../../shared/engine/fiscal-params-carryforward.helper';
import {
  computeNet113RetainedIsrCents,
  type Isr113MovementLike
} from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import { computeDiotReportData } from '../../shared/engine/diot.engine';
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
  periodo: number
): DiotReportResponse {
  const company = getCompanyById(companyId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const cfdis = getCfdiDocuments(company.id);
  const trialBalance = computeTrialBalance(company.id, ejercicio, periodo);
  const thirdParties = getThirdPartiesByCompany(company.id);

  const periodPolizas = getPolizas(company.id, ejercicio, periodo);

  return computeDiotReportData({
    company,
    ejercicio,
    periodo,
    cfdis,
    polizaIdsInPeriod: new Set(periodPolizas.map((p) => p.id)),
    trialBalance,
    thirdParties,
    periodPolizas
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
};

function mapTaxParamRow(
  companyId: string,
  ejercicio: number,
  periodo: number,
  row?: TaxParamRow | null
): TaxParametersRecord {
  return {
    companyId,
    ejercicio,
    periodo,
    coeficienteUtilidad: Number(row?.coeficiente_utilidad ?? 0),
    perdidasFiscalesPendientes: Number(row?.perdidas_fiscales_pendientes ?? 0),
    pagosProvisionalesAnteriores: Number(row?.pagos_provisionales_anteriores ?? 0),
    saldoFavorIvaAnterior: Number(row?.saldo_favor_iva_anterior ?? 0),
    tipoCambioDofCierre: Number(row?.tipo_cambio_dof_cierre ?? 0),
    ptuPagadaEjercicio: Number(row?.ptu_pagada_ejercicio ?? 0)
  };
}

function getYtd113IsrCharges(companyId: string, ejercicio: number, cutoffPeriod: number): number {
  const rows = db
    .query(`
      SELECT m.cargo, m.abono, m.referencia, m.concepto
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      INNER JOIN accounts a ON m.account_id = a.id
      WHERE p.company_id = ? AND p.ejercicio = ? AND p.periodo >= 1 AND p.periodo <= ?
        AND (a.code = '113-02-001' OR a.sat_group_code = '113.02')
    `)
    .all(companyId, ejercicio, cutoffPeriod) as Isr113MovementLike[];
  return fromCents(computeNet113RetainedIsrCents(rows));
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
  byPeriod: ReadonlyMap<number, TaxParametersRecord>
): TaxParametersRecord {
  const fallback0 = byPeriod.get(0) ?? mapTaxParamRow(companyId, ejercicio, 0, null);
  if (periodo <= 1) return resolveDynamicTaxParametersSync({ periodo, byPeriod, fallback0, hasActivity: false, computeMonthWp: () => { throw new Error('unused'); } });
  const cutoff = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo - 1));
  const company = getCompanyById(companyId);
  const cfdis = company ? getCfdiDocuments(company.id) : [];
  const hasPols = Boolean(company && db.query('SELECT 1 as found FROM polizas WHERE company_id = ? AND ejercicio = ? AND periodo >= 1 AND periodo <= ? LIMIT 1').get(company.id, ejercicio, cutoff));
  const hasActivity = Boolean(company && (cfdis.length > 0 || hasPols));
  const rules = hasActivity ? listAccountingRulesRepo(company!.id) : [];
  const thirdParties = hasActivity ? getThirdPartiesByCompany(company!.id) : [];
  const fixedAssets = hasActivity
    ? (db.query('SELECT * FROM fixed_assets WHERE company_id = ?').all(company!.id) as FixedAssetDbRow[]).map(mapFixedAssetRow)
    : [];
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
        parameters: monthParams,
        trialBalance: computeTrialBalance(company!.id, ejercicio, m),
        cfdis,
        rules,
        thirdParties,
        fixedAssets,
        ytdIsrRetenidoCharges: getYtd113IsrCharges(company!.id, ejercicio, m),
        periodPolizas: getPolizas(company!.id, ejercicio, m)
      })
  });
}

export function getTaxParameters(
  companyId: string,
  ejercicio: number,
  periodo = 0
): TaxParametersRecord {
  const byPeriod = loadTaxParamMap(companyId, ejercicio, periodo);
  return resolveTaxParamsFromMap(companyId, ejercicio, periodo, byPeriod);
}

export function saveTaxParameters(
  companyId: string,
  ejercicio: number,
  input: Partial<Omit<TaxParametersRecord, 'companyId' | 'ejercicio'>>
): TaxParametersRecord {
  const periodo = input.periodo ?? 0;
  if (periodo > 0) {
    assertPeriodOpen(companyId, ejercicio, periodo);
  } else {
    for (let p = 1; p <= 12; p += 1) {
      assertPeriodOpen(companyId, ejercicio, p);
    }
  }
  const byPeriod = loadTaxParamMap(companyId, ejercicio, periodo);
  const withoutTarget = new Map(byPeriod);
  if (periodo > 1) withoutTarget.delete(periodo);
  const autoCarried = resolveTaxParamsFromMap(companyId, ejercicio, periodo, withoutTarget);
  const next = buildPersistableTaxParams({
    companyId,
    ejercicio,
    targetPeriod: periodo,
    input,
    autoCarried,
    existingSaved: byPeriod.get(periodo)
  });

  db.prepare(`
    INSERT INTO tax_parameters (
      company_id, ejercicio, periodo, coeficiente_utilidad, perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores, saldo_favor_iva_anterior, tipo_cambio_dof_cierre, ptu_pagada_ejercicio
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, ejercicio, periodo) DO UPDATE SET
      coeficiente_utilidad = excluded.coeficiente_utilidad,
      perdidas_fiscales_pendientes = excluded.perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores = excluded.pagos_provisionales_anteriores,
      saldo_favor_iva_anterior = excluded.saldo_favor_iva_anterior,
      tipo_cambio_dof_cierre = excluded.tipo_cambio_dof_cierre,
      ptu_pagada_ejercicio = excluded.ptu_pagada_ejercicio
  `).run(
    companyId,
    ejercicio,
    periodo,
    next.coeficienteUtilidad,
    fromCents(toCents(next.perdidasFiscalesPendientes)),
    fromCents(toCents(next.pagosProvisionalesAnteriores)),
    fromCents(toCents(next.saldoFavorIvaAnterior)),
    next.tipoCambioDofCierre,
    fromCents(toCents(next.ptuPagadaEjercicio ?? 0))
  );

  return getTaxParameters(companyId, ejercicio, periodo);
}

export function getFiscalWorkpaperReport(
  companyId: string,
  ejercicio: number,
  periodo: number
): FiscalWorkpaperResponse {
  const company = getCompanyById(companyId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const parameters = getTaxParameters(company.id, ejercicio, periodo);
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

  return computeFiscalWorkpaperFromTrialBalance({
    company,
    ejercicio,
    periodo,
    parameters,
    trialBalance,
    cfdis,
    rules,
    thirdParties,
    fixedAssets,
    ytdIsrRetenidoCharges,
    periodPolizas
  });
}

export function getCxcCxpAgingRepo(
  companyId: string,
  asOfIso?: string,
  userId?: string | null
): CxcCxpAgingResponse {
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
  const cfdis = getCfdiDocuments(company.id);
  return computeCxcCxpAging({ companyId: company.id, cfdis, asOfIso });
}

export async function verifyCfdisSatBatchRepo(
  companyId: string,
  cfdiIds: string[],
  userId?: string | null
): Promise<SatBatchVerifyResult> {
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const uniqueIds = Array.from(
    new Set(cfdiIds.map((id) => String(id || '').trim()).filter(Boolean))
  ).slice(0, 50);

  if (uniqueIds.length === 0) {
    return { checkedCount: 0, updatedCount: 0, cancelledWithPolizaCount: 0, items: [] };
  }

  const targets = uniqueIds
    .map((id) => getCfdiById(id))
    .filter((c): c is NonNullable<typeof c> => c !== null && c.companyId === company.id);

  const items: SatBatchVerifyResult['items'] = [];
  let updatedCount = 0;
  const updateStmt = db.prepare(
    'UPDATE cfdi_documents SET status_sat = ? WHERE id = ? AND company_id = ?'
  );
  const efosStmt = db.query('SELECT situacion FROM sat_efos_69b WHERE rfc = ?');

  for (let i = 0; i < targets.length; i += 5) {
    const chunk = targets.slice(i, i + 5);
    const chunkResults = await Promise.all(
      chunk.map(async (cfdi) => {
        const res = await querySatCfdiStatusSoap({
          rfcEmisor: cfdi.emisorRfc,
          rfcReceptor: cfdi.receptorRfc,
          total: cfdi.total,
          uuid: cfdi.uuid,
          currentStatus: cfdi.statusSat
        });

        let validacionEfos: string = res.validacionEfos;
        if (validacionEfos === '200_LIMPIO') {
          const efosRow = efosStmt.get(cfdi.emisorRfc.trim().toUpperCase()) as {
            situacion?: string;
          } | null;
          const sit = String(efosRow?.situacion || '').toUpperCase();
          if (sit.includes('PRESUNTO') || sit.includes('DEFINITIV')) {
            validacionEfos = '100_PRESUNTO_O_DEFINITIVO_69B';
          }
        }

        if (res.modoConsulta !== 'OFFLINE_UNVERIFIED') {
          updateStmt.run(res.estadoSat, cfdi.id, company.id);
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

  return {
    checkedCount: items.length,
    updatedCount,
    cancelledWithPolizaCount: items.filter((item) => item.cancelledWithPoliza).length,
    items
  };
}
