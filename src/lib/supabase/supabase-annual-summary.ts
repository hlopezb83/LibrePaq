import { readRows } from './validated-rows';
import { buildAnnualMonthlyBalancesFromMovements, computeAnnualFixedAssetFiscalDeduction } from '../../shared/engine/annual-tax-balances.helper';
import { computeDisposedAssetsBookValueOffset, resolveAnnualXmlDeductedUuids } from '../../shared/engine/annual-tax-assets.helper';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from '../../shared/engine/annual-tax-inflation.helper';
import { computeAnnualTaxSummary } from '../../shared/engine/annual-tax.engine';
import type { JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import { computeNet113RetainedIsrCents } from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { mapSupabaseCfdi } from './supabase-cfdi-mappers';
import { mapSupabaseAccount, mapSupabaseCompany } from './supabase-mappers';
import { mapAnnualAssetRow, mapAnnualSnapshotRow, resolveAnnualPaymentsProvisioned } from './supabase-annual-tax-helpers';
import { loadAnnualInputs } from './supabase-annual-inputs';

export function summarizeAnnualInputs(
  company: ReturnType<typeof mapSupabaseCompany>, targetYear: number, annual: Awaited<ReturnType<typeof loadAnnualInputs>>
) {
  const {
    rawAccounts, movs, nextJanMovs, snapRes, taxRes, rawAssets, rules, lossCarryforwards,
    thirdParties, rawCfdiRows, customInpcEntries
  } = annual;
  const accounts = rawAccounts.map((r) => mapSupabaseAccount(r));
  const joinedMovs: Array<
    JoinedPolizaMovementInput & { poliza_id?: string | null; referencia?: string | null; concepto?: string | null }
  > = [...movs, ...nextJanMovs];
  const { trialBalance, monthlyBalancesByPeriod } = buildAnnualMonthlyBalancesFromMovements(
    accounts,
    joinedMovs,
    targetYear
  );
  const cfdis = rawCfdiRows.map((r) => mapSupabaseCfdi(r));
  const assets = rawAssets.map((a) => mapAnnualAssetRow(a as Record<string, unknown>));
  const isResicoPm = (company.regimenFiscal || '601').slice(0, 3) === '626' && company.rfc.trim().length !== 13;
  const xmlDeductedUuids = resolveAnnualXmlDeductedUuids(company, cfdis, targetYear);
  const fixedAssetsFiscalDeduction = computeAnnualFixedAssetFiscalDeduction(
    assets, targetYear, customInpcEntries, xmlDeductedUuids, isResicoPm
  );
  const disposedAssetsNetBookValue = computeDisposedAssetsBookValueOffset(assets, targetYear, xmlDeductedUuids);
  const inputs = mapAnnualSnapshotRow((snapRes.data as Record<string, unknown> | null) ?? null, company.id, targetYear, customInpcEntries);
  const taxRows = readRows(taxRes.data ?? []);
  const taxRow = taxRows[0] ?? null;
  const paymentsProvisioned = resolveAnnualPaymentsProvisioned({
    accounts,
    movs: joinedMovs,
    ejercicio: targetYear,
    taxRows
  });
  const isrFavorIds = new Set(accounts.filter((a) => !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02')).map((a) => a.id));
  const bankIsrIds = new Set(accounts.filter((a) => isBankIsrRetentionAccount(a)).map((a) => a.id));
  const inTargetYear = (row: (typeof joinedMovs)[number]) => {
    const p = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
    return Boolean(p && p.ejercicio === targetYear && p.periodo >= 1 && p.periodo <= 12);
  };
  const ytdIsrRetCents = computeNet113RetainedIsrCents(joinedMovs.filter((r) => isrFavorIds.has(r.account_id) && inTargetYear(r)));
  const ytdBankIsrCents = computeNet113RetainedIsrCents(joinedMovs.filter((r) => bankIsrIds.has(r.account_id) && inTargetYear(r)));
  const isrFavorAcc = trialBalance.find((a) => !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02'));
  const init113Cents = Math.max(0, toCents(isrFavorAcc?.initialBalance ?? 0));
  const isrRetenidoAcreditable = fromCents(Math.max(ytdIsrRetCents, init113Cents > 0 ? Math.max(0, toCents(isrFavorAcc?.finalBalance ?? 0)) : 0));
  const bankFinalCents = trialBalance.filter((a) => isBankIsrRetentionAccount(a) && toCents(a.initialBalance) > 0).reduce((s, a) => s + Math.max(0, toCents(a.finalBalance)), 0);
  const bankIsrRetenidoAcreditable = fromCents(Math.max(ytdBankIsrCents, bankFinalCents));

  return computeAnnualTaxSummary({
    company,
    ejercicio: targetYear,
    trialBalance,
    monthlyBalancesByPeriod,
    fixedAssetsFiscalDeduction,
    disposedAssetsNetBookValue,
    paymentsProvisioned,
    perdidasFiscalesPendientes: Number(taxRow?.perdidas_fiscales_pendientes ?? 0),
    lossCarryforwards,
    isrRetenidoAcreditable,
    bankIsrRetenidoAcreditable,
    inputs,
    cfdis,
    rules,
    thirdParties,
    customInpcEntries
  });
}
