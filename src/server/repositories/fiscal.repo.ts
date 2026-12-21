import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import { assertAccountingInvariant, computeCxcCxpAging, computeFiscalWorkpaperFromTrialBalance } from '../../shared/accounting-engine';
import { applyInpcFiscalLossesIfUnset } from '../../shared/engine/fiscal-params-carryforward.helper';
import { computeDiotReportData } from '../../shared/engine/diot.engine';
import { normalizeRfc69BKey } from '../../shared/sat-69b';
import { querySatCfdiStatusSoap } from '../sat-soap';
import type { CxcCxpAgingResponse, DiotReportResponse, FiscalWorkpaperResponse, SatBatchVerifyResult } from '../../shared/types';
import { getCompanyById } from './companies.repo';
import { getCfdiById, getCfdiDocuments } from './cfdi.repo';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import { getPolizas } from './polizas.repo';
import { getThirdPartiesByCompany } from './third-parties.repo';
import { listCustomInpcEntriesSqlite } from './fixed-assets-inpc.repo';
import { getFiscalLossesForWorkpaper, getYtd113IsrCharges, getYtdBank113IsrCharges, getYtdSuaIsnPaidCharges } from './fiscal-ytd113.repo';
import { computeTrialBalance } from './trial-balance.repo';
import { getTaxParameters } from './fiscal-parameters';
export { getTaxParameters, saveTaxParameters } from './fiscal-parameters';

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

export function getFiscalWorkpaperReport(
  companyId: string,
  ejercicio: number,
  periodo: number,
  userId?: string | null,
  userEmail?: string | null,
  snapshot?: { trialBalance: ReturnType<typeof computeTrialBalance>; cfdis: ReturnType<typeof getCfdiDocuments>; polizas: ReturnType<typeof getPolizas> }
): FiscalWorkpaperResponse {
  const company = getCompanyById(companyId, userId, userEmail);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const customInpcEntries = listCustomInpcEntriesSqlite(company.id);
  const rawParameters = getTaxParameters(company.id, ejercicio, periodo, userId, userEmail);
  const parameters = applyInpcFiscalLossesIfUnset(
    rawParameters, getFiscalLossesForWorkpaper(company.id), ejercicio, periodo, customInpcEntries
  );
  const trialBalance = snapshot?.trialBalance ?? computeTrialBalance(company.id, ejercicio, periodo);
  const cfdis = snapshot?.cfdis ?? getCfdiDocuments(company.id);
  const rules = listAccountingRulesRepo(company.id);
  const thirdParties = getThirdPartiesByCompany(company.id);
  const periodPolizas = snapshot?.polizas ?? getPolizas(company.id, ejercicio, periodo);
  const fixedAssets = (
    db.query<FixedAssetDbRow, [string]>('SELECT * FROM fixed_assets WHERE company_id = ?').all(company.id)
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
  const cfdis = getCfdiDocuments(company.id, { portfolioOnly: true });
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
