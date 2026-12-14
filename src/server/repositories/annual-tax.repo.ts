import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import { buildAnnualMonthlyBalancesFromMovements, computeAnnualFixedAssetFiscalDeduction, computeAnnualProvisionalPayments } from '../../shared/engine/annual-tax-balances.helper';
import { computeDisposedAssetsBookValueOffset, resolveAnnualXmlDeductedUuids } from '../../shared/engine/annual-tax-assets.helper';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from '../../shared/engine/annual-tax-inflation.helper';
import { computeAnnualTaxSummary } from '../../shared/engine/annual-tax.engine';
import { computeNet113RetainedIsrCents } from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import { assertAccountingInvariant, fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AnnualTaxSummaryResponse } from '../../shared/types/annual-tax.types';
import { getAccounts } from './accounts.repo';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import { getCfdiDocuments } from './cfdi.repo';
import { getCompanyById } from './companies.repo';
import { getTaxParameters } from './fiscal.repo';
import { listCustomInpcEntriesSqlite } from './fixed-assets.repo';
import { getThirdPartiesByCompany } from './third-parties.repo';
import { ensureAnnualAndInventoryTables, listFiscalLossesRepo } from './annual-fiscal-losses';
export { ensureAnnualAndInventoryTables, listFiscalLossesRepo, upsertFiscalLossRepo, deleteFiscalLossRepo } from './annual-fiscal-losses';
import { getAnnualTaxInputsRepo } from './annual-tax-inputs';
export { getAnnualTaxInputsRepo, saveAnnualTaxInputsRepo } from './annual-tax-inputs';

export function getAnnualTaxSummaryRepo(
  companyId: string,
  ejercicio?: number,
  userId?: string | null
): AnnualTaxSummaryResponse {
  ensureAnnualAndInventoryTables(db);
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const targetYear = ejercicio && ejercicio > 2000 ? ejercicio : company.currentYear;
  const accounts = getAccounts(company.id);
  const rawMovs = db
    .query<{
      poliza_id: string; account_id: string; cargo: number; abono: number;
      referencia?: string | null; concepto?: string | null;
      company_id: string; ejercicio: number; periodo: number; origin?: string | null;
    }, [string, number, number]>(`
      SELECT m.poliza_id, m.account_id, m.cargo, m.abono, m.referencia, m.concepto, p.company_id, p.ejercicio, p.periodo, p.origin
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      WHERE p.company_id = ? AND (p.ejercicio <= ? OR (p.ejercicio = ? AND p.periodo = 1))
    `)
    .all(company.id, targetYear, targetYear + 1);

  const joinedMovs = rawMovs.map((r) => ({
    poliza_id: r.poliza_id,
    account_id: r.account_id, cargo: r.cargo, abono: r.abono,
    referencia: r.referencia ?? null, concepto: r.concepto ?? null,
    polizas: { company_id: r.company_id, ejercicio: r.ejercicio, periodo: r.periodo, origin: r.origin ?? null }
  }));

  const { trialBalance, monthlyBalancesByPeriod } = buildAnnualMonthlyBalancesFromMovements(accounts, joinedMovs, targetYear);
  const assets = (db.query<FixedAssetDbRow, [string]>('SELECT * FROM fixed_assets WHERE company_id = ?').all(company.id)).map(mapFixedAssetRow);
  const customInpcEntries = listCustomInpcEntriesSqlite(company.id);
  const cfdis = getCfdiDocuments(company.id);
  const isResicoPm = (company.regimenFiscal || '601').slice(0, 3) === '626' && company.rfc.trim().length !== 13;
  const xmlDeductedUuids = resolveAnnualXmlDeductedUuids(company, cfdis, targetYear);
  const fixedAssetsFiscalDeduction = computeAnnualFixedAssetFiscalDeduction(
    assets, targetYear, customInpcEntries, xmlDeductedUuids, isResicoPm
  );
  const disposedAssetsNetBookValue = computeDisposedAssetsBookValueOffset(assets, targetYear, xmlDeductedUuids);
  const taxRows = db
    .query<{ periodo: number; pagos_provisionales_anteriores: number; perdidas_fiscales_pendientes: number; override_pagos_anteriores?: number | boolean | null }, [string, number]>('SELECT periodo, pagos_provisionales_anteriores, perdidas_fiscales_pendientes, override_pagos_anteriores FROM tax_parameters WHERE company_id = ? AND ejercicio = ? ORDER BY periodo DESC')
    .all(company.id, targetYear);
  const taxParams = getTaxParameters(company.id, targetYear);
  const p13Override = taxRows.find((r) => Number(r.periodo) === 13 && Boolean(r.override_pagos_anteriores));
  const paymentsProvisioned = p13Override
    ? fromCents(Math.max(0, toCents(Number(p13Override.pagos_provisionales_anteriores ?? 0))))
    : computeAnnualProvisionalPayments({
        accounts, movs: joinedMovs, ejercicio: targetYear,
        taxParameterRows: taxRows.map((r) => ({ periodo: Number(r.periodo ?? 0), pagosProvisionalesAnteriores: Number(r.pagos_provisionales_anteriores ?? 0) }))
      });
  const inputs = getAnnualTaxInputsRepo(company.id, targetYear, customInpcEntries);
  const rules = listAccountingRulesRepo(company.id);
  const thirdParties = getThirdPartiesByCompany(company.id);
  const lossCarryforwards = listFiscalLossesRepo(company.id, userId);

  const isrFavorIds = new Set(accounts.filter((a) => !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02')).map((a) => a.id));
  const bankIsrIds = new Set(accounts.filter((a) => isBankIsrRetentionAccount(a)).map((a) => a.id));
  const inYear = (r: (typeof joinedMovs)[number]) => r.polizas.ejercicio === targetYear && r.polizas.periodo >= 1 && r.polizas.periodo <= 12;
  const ytdIsrRetCents = computeNet113RetainedIsrCents(joinedMovs.filter((r) => isrFavorIds.has(r.account_id) && inYear(r)));
  const ytdBankIsrCents = computeNet113RetainedIsrCents(joinedMovs.filter((r) => bankIsrIds.has(r.account_id) && inYear(r)));
  const isrFavorAcc = trialBalance.find((a) => !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02'));
  const init113Cents = Math.max(0, toCents(isrFavorAcc?.initialBalance ?? 0));
  const isrRetenidoAcreditable = fromCents(Math.max(ytdIsrRetCents, init113Cents > 0 ? Math.max(0, toCents(isrFavorAcc?.finalBalance ?? 0)) : 0));
  const bankFinalCents = trialBalance.filter((a) => isBankIsrRetentionAccount(a) && toCents(a.initialBalance) > 0).reduce((s, a) => s + Math.max(0, toCents(a.finalBalance)), 0);
  const bankIsrRetenidoAcreditable = fromCents(Math.max(ytdBankIsrCents, bankFinalCents));

  return computeAnnualTaxSummary({
    company, ejercicio: targetYear, trialBalance, monthlyBalancesByPeriod,
    fixedAssetsFiscalDeduction, disposedAssetsNetBookValue, paymentsProvisioned,
    perdidasFiscalesPendientes: taxRows[0]?.perdidas_fiscales_pendientes ?? taxParams.perdidasFiscalesPendientes,
    lossCarryforwards, isrRetenidoAcreditable, bankIsrRetenidoAcreditable, inputs, cfdis, rules, thirdParties, customInpcEntries
  });
}
