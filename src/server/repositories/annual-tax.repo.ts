import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import type { SqliteDdlTarget } from '../db-ddl';
import {
  buildAnnualMonthlyBalancesFromMovements,
  computeAnnualFixedAssetFiscalDeduction,
  computeAnnualProvisionalPayments
} from '../../shared/engine/annual-tax-balances.helper';
import { computeDisposedAssetsBookValueOffset, resolveAnnualXmlDeductedUuids } from '../../shared/engine/annual-tax-assets.helper';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from '../../shared/engine/annual-tax-inflation.helper';
import { computeAnnualTaxSummary, resolveAnnualInpcPair } from '../../shared/engine/annual-tax.engine';
import { computeNet113RetainedIsrCents } from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import { assertAccountingInvariant, fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { CustomInpcEntry } from '../../shared/types';
import type { AnnualTaxInputs, AnnualTaxSummaryResponse } from '../../shared/types/annual-tax.types';
import type { Sueldos605ManualInputs } from '../../shared/engine/sueldos-605.types';
import type { FiscalLossCarryforward } from '../../shared/types/ronda11.types';
import { getAccounts } from './accounts.repo';
import { listAccountingRulesRepo } from './accounting-rules.repo';
import { getCfdiDocuments } from './cfdi.repo';
import { getCompanyById } from './companies.repo';
import { getTaxParameters } from './fiscal.repo';
import { listCustomInpcEntriesSqlite } from './fixed-assets.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getThirdPartiesByCompany } from './third-parties.repo';

interface AnnualSnapshotDbRow {
  id: string; company_id: string; ejercicio: number;
  inpc_cierre_anterior: number; inpc_cierre_actual: number;
  cuca_inicial: number; aportaciones_capital: number; reducciones_capital: number;
  cufin_inicial: number; dividendos_pagados: number;
  ptu_pagada_anterior: number; no_deducibles_manual: number;
  deducciones_personales?: number; sueldos_605_inputs?: string | null; updated_at: string;
}

const ANNUAL_AND_INVENTORY_DDL = `
  CREATE TABLE IF NOT EXISTS annual_tax_snapshots (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, ejercicio INTEGER NOT NULL,
    inpc_cierre_anterior REAL NOT NULL DEFAULT 137.949, inpc_cierre_actual REAL NOT NULL DEFAULT 143.042,
    cuca_inicial REAL NOT NULL DEFAULT 0, aportaciones_capital REAL NOT NULL DEFAULT 0, reducciones_capital REAL NOT NULL DEFAULT 0,
    cufin_inicial REAL NOT NULL DEFAULT 0, dividendos_pagados REAL NOT NULL DEFAULT 0,
    ptu_pagada_anterior REAL NOT NULL DEFAULT 0, no_deducibles_manual REAL NOT NULL DEFAULT 0,
    deducciones_personales REAL NOT NULL DEFAULT 0, sueldos_605_inputs TEXT DEFAULT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(company_id, ejercicio)
  );
  CREATE INDEX IF NOT EXISTS idx_annual_tax_snapshots_company ON annual_tax_snapshots(company_id);
  CREATE TABLE IF NOT EXISTS inventory_periods (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, ejercicio INTEGER NOT NULL, periodo INTEGER NOT NULL,
    initial_inventory REAL NOT NULL DEFAULT 0, purchases_override REAL, final_inventory REAL NOT NULL DEFAULT 0,
    method TEXT NOT NULL DEFAULT 'ANALITICO' CHECK (method IN ('ANALITICO','PERPETUO')), poliza_id TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(company_id, ejercicio, periodo)
  );
  CREATE INDEX IF NOT EXISTS idx_inventory_periods_company ON inventory_periods(company_id, ejercicio);
  CREATE TABLE IF NOT EXISTS fiscal_loss_carryforwards (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, loss_year INTEGER NOT NULL,
    original_amount REAL NOT NULL DEFAULT 0, applied_amount REAL NOT NULL DEFAULT 0, remaining_amount REAL NOT NULL DEFAULT 0,
    inpc_first_update_month INTEGER, inpc_last_applied REAL, notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(company_id, loss_year)
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_loss_carryforwards_company ON fiscal_loss_carryforwards(company_id, loss_year);
`;

export function ensureAnnualAndInventoryTables(database: SqliteDdlTarget = db): void {
  database.exec(ANNUAL_AND_INVENTORY_DDL);
  for (const colDef of ['deducciones_personales REAL NOT NULL DEFAULT 0', 'sueldos_605_inputs TEXT DEFAULT NULL']) {
    try { database.exec(`ALTER TABLE annual_tax_snapshots ADD COLUMN ${colDef}`); } catch { /* exists */ }
  }
}

function mapSnapshotRow(row: AnnualSnapshotDbRow): AnnualTaxInputs {
  let sueldos605Inputs: Sueldos605ManualInputs | undefined;
  if (row.sueldos_605_inputs) {
    try { sueldos605Inputs = JSON.parse(row.sueldos_605_inputs) as Sueldos605ManualInputs; } catch { /* ignore */ }
  }
  return {
    companyId: row.company_id, ejercicio: Number(row.ejercicio),
    inpcCierreAnterior: Number(row.inpc_cierre_anterior), inpcCierreActual: Number(row.inpc_cierre_actual),
    cucaInicial: Number(row.cuca_inicial ?? 0), aportacionesCapital: Number(row.aportaciones_capital ?? 0),
    reduccionesCapital: Number(row.reducciones_capital ?? 0), cufinInicial: Number(row.cufin_inicial ?? 0),
    dividendosPagados: Number(row.dividendos_pagados ?? 0), ptuPagadaAnterior: Number(row.ptu_pagada_anterior ?? 0),
    noDeduciblesManual: Number(row.no_deducibles_manual ?? 0),
    deduccionesPersonales: Number(row.deducciones_personales ?? 0),
    ...(sueldos605Inputs ? { sueldos605Inputs } : {}),
    updatedAt: row.updated_at
  };
}

export function listFiscalLossesRepo(companyId: string, userId?: string | null): FiscalLossCarryforward[] {
  ensureAnnualAndInventoryTables(db);
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
  const rows = db
    .query('SELECT * FROM fiscal_loss_carryforwards WHERE company_id = ? ORDER BY loss_year ASC')
    .all(companyId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    companyId: String(r.company_id),
    lossYear: Number(r.loss_year),
    originalAmount: Number(r.original_amount ?? 0),
    appliedAmount: Number(r.applied_amount ?? 0),
    remainingAmount: Number(r.remaining_amount ?? 0),
    inpcFirstUpdateMonth: r.inpc_first_update_month !== null && r.inpc_first_update_month !== undefined ? Number(r.inpc_first_update_month) : null,
    inpcLastApplied: r.inpc_last_applied !== null && r.inpc_last_applied !== undefined ? Number(r.inpc_last_applied) : null,
    notes: String(r.notes ?? ''),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  }));
}

export function upsertFiscalLossRepo(
  companyId: string,
  payload: Omit<FiscalLossCarryforward, 'id' | 'companyId' | 'updatedAt'> & { id?: string },
  userId?: string | null,
  ejercicio?: number
): FiscalLossCarryforward[] {
  ensureAnnualAndInventoryTables(db);
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
  const targetYear = ejercicio && ejercicio >= 2000 ? Math.round(ejercicio) : company.currentYear;
  assertPeriodOpen(company.id, targetYear, 12);
  assertPeriodOpen(company.id, targetYear, 13);
  const lossYear = Math.round(Number(payload.lossYear));
  assertAccountingInvariant(Number.isFinite(lossYear) && lossYear >= 1990 && lossYear <= 2100, 'INVALID_LOSS_YEAR', 'Año de origen de pérdida inválido.');
  const origCents = toCents(payload.originalAmount);
  const appCents = toCents(payload.appliedAmount);
  assertAccountingInvariant(origCents >= 0 && appCents >= 0, 'INVALID_FISCAL_LOSS_AMOUNT', 'Los montos de pérdida fiscal no pueden ser negativos.');
  const orig = fromCents(origCents);
  const app = fromCents(appCents);
  const remCents = payload.remainingAmount !== undefined ? toCents(payload.remainingAmount) : Math.max(0, origCents - appCents);
  assertAccountingInvariant(
    remCents >= 0 && remCents <= origCents,
    'INVALID_FISCAL_LOSS_REMAINING',
    'El remanente por amortizar debe estar entre 0 y el monto original de la pérdida.'
  );
  const rem = fromCents(remCents);
  const id = payload.id || `flc_${companyId}_${lossYear}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO fiscal_loss_carryforwards (
      id, company_id, loss_year, original_amount, applied_amount, remaining_amount,
      inpc_first_update_month, inpc_last_applied, notes, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, loss_year) DO UPDATE SET
      original_amount = excluded.original_amount,
      applied_amount = excluded.applied_amount,
      remaining_amount = excluded.remaining_amount,
      inpc_first_update_month = excluded.inpc_first_update_month,
      inpc_last_applied = excluded.inpc_last_applied,
      notes = excluded.notes,
      updated_at = excluded.updated_at
  `).run(
    id, companyId, lossYear, orig, app, rem,
    payload.inpcFirstUpdateMonth ?? null, payload.inpcLastApplied ?? null, payload.notes ?? '', now
  );
  return listFiscalLossesRepo(companyId, userId);
}

export function deleteFiscalLossRepo(
  companyId: string,
  lossId: string,
  userId?: string | null,
  ejercicio?: number
): FiscalLossCarryforward[] {
  ensureAnnualAndInventoryTables(db);
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
  const targetYear = ejercicio && ejercicio >= 2000 ? Math.round(ejercicio) : company.currentYear;
  assertPeriodOpen(company.id, targetYear, 12);
  assertPeriodOpen(company.id, targetYear, 13);
  db.prepare('DELETE FROM fiscal_loss_carryforwards WHERE company_id = ? AND id = ?').run(companyId, lossId);
  return listFiscalLossesRepo(companyId, userId);
}

export function getAnnualTaxInputsRepo(
  companyId: string,
  ejercicio: number,
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>
): AnnualTaxInputs {
  ensureAnnualAndInventoryTables(db);
  const row = db
    .query('SELECT * FROM annual_tax_snapshots WHERE company_id = ? AND ejercicio = ?')
    .get(companyId, ejercicio) as AnnualSnapshotDbRow | null;
  if (row) return mapSnapshotRow(row);
  const defaults = resolveAnnualInpcPair(ejercicio, undefined, undefined, customInpcEntries);
  return {
    companyId, ejercicio, inpcCierreAnterior: defaults.inpcCierreAnterior, inpcCierreActual: defaults.inpcCierreActual,
    cucaInicial: 0, aportacionesCapital: 0, reduccionesCapital: 0,
    cufinInicial: 0, dividendosPagados: 0, ptuPagadaAnterior: 0, noDeduciblesManual: 0, deduccionesPersonales: 0
  };
}

export function saveAnnualTaxInputsRepo(
  companyId: string,
  ejercicio: number,
  input: Partial<Omit<AnnualTaxInputs, 'companyId' | 'ejercicio' | 'updatedAt'>>,
  userId?: string | null
): AnnualTaxInputs {
  ensureAnnualAndInventoryTables(db);
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
  assertPeriodOpen(companyId, ejercicio, 12);
  assertPeriodOpen(companyId, ejercicio, 13);

  const current = getAnnualTaxInputsRepo(companyId, ejercicio);
  const cleanNum = (val: number | undefined, fallback: number) =>
    val !== undefined && Number.isFinite(Number(val)) ? Math.max(0, Number(val)) : fallback;
  const inpcAnt = input.inpcCierreAnterior !== undefined && Number(input.inpcCierreAnterior) > 0 ? Number(input.inpcCierreAnterior) : current.inpcCierreAnterior;
  const inpcAct = input.inpcCierreActual !== undefined && Number(input.inpcCierreActual) > 0 ? Number(input.inpcCierreActual) : current.inpcCierreActual;
  const next: AnnualTaxInputs = {
    companyId, ejercicio, inpcCierreAnterior: inpcAnt, inpcCierreActual: inpcAct,
    cucaInicial: fromCents(toCents(cleanNum(input.cucaInicial, current.cucaInicial))),
    aportacionesCapital: fromCents(toCents(cleanNum(input.aportacionesCapital, current.aportacionesCapital))),
    reduccionesCapital: fromCents(toCents(cleanNum(input.reduccionesCapital, current.reduccionesCapital))),
    cufinInicial: fromCents(toCents(cleanNum(input.cufinInicial, current.cufinInicial))),
    dividendosPagados: fromCents(toCents(cleanNum(input.dividendosPagados, current.dividendosPagados))),
    ptuPagadaAnterior: fromCents(toCents(cleanNum(input.ptuPagadaAnterior, current.ptuPagadaAnterior))),
    noDeduciblesManual: fromCents(toCents(cleanNum(input.noDeduciblesManual, current.noDeduciblesManual))),
    deduccionesPersonales: fromCents(toCents(cleanNum(input.deduccionesPersonales, current.deduccionesPersonales ?? 0)))
  };
  const next605Json =
    input.sueldos605Inputs !== undefined
      ? (input.sueldos605Inputs ? JSON.stringify(input.sueldos605Inputs) : null)
      : (current.sueldos605Inputs ? JSON.stringify(current.sueldos605Inputs) : null);
  const now = new Date().toISOString();
  const id = `ats_${companyId}_${ejercicio}`;
  db.prepare(`
    INSERT INTO annual_tax_snapshots (
      id, company_id, ejercicio, inpc_cierre_anterior, inpc_cierre_actual,
      cuca_inicial, aportaciones_capital, reducciones_capital,
      cufin_inicial, dividendos_pagados, ptu_pagada_anterior, no_deducibles_manual, deducciones_personales, sueldos_605_inputs, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, ejercicio) DO UPDATE SET
      inpc_cierre_anterior = excluded.inpc_cierre_anterior, inpc_cierre_actual = excluded.inpc_cierre_actual,
      cuca_inicial = excluded.cuca_inicial, aportaciones_capital = excluded.aportaciones_capital,
      reducciones_capital = excluded.reducciones_capital, cufin_inicial = excluded.cufin_inicial,
      dividendos_pagados = excluded.dividendos_pagados, ptu_pagada_anterior = excluded.ptu_pagada_anterior,
      no_deducibles_manual = excluded.no_deducibles_manual, deducciones_personales = excluded.deducciones_personales,
      sueldos_605_inputs = excluded.sueldos_605_inputs, updated_at = excluded.updated_at
  `).run(
    id, companyId, ejercicio, next.inpcCierreAnterior, next.inpcCierreActual,
    next.cucaInicial, next.aportacionesCapital, next.reduccionesCapital,
    next.cufinInicial, next.dividendosPagados, next.ptuPagadaAnterior,
    next.noDeduciblesManual, next.deduccionesPersonales ?? 0, next605Json, now
  );
  if (input.pagosProvisionalesEfectuados !== undefined) {
    const baseP = getTaxParameters(companyId, ejercicio);
    db.prepare(`INSERT INTO tax_parameters (company_id, ejercicio, periodo, coeficiente_utilidad, perdidas_fiscales_pendientes, pagos_provisionales_anteriores, saldo_favor_iva_anterior, tipo_cambio_dof_cierre, ptu_pagada_ejercicio, override_pagos_anteriores, override_saldo_favor_iva) VALUES (?, ?, 13, ?, ?, ?, ?, ?, ?, 1, 0) ON CONFLICT(company_id, ejercicio, periodo) DO UPDATE SET pagos_provisionales_anteriores = excluded.pagos_provisionales_anteriores, override_pagos_anteriores = 1`)
      .run(companyId, ejercicio, baseP.coeficienteUtilidad, baseP.perdidasFiscalesPendientes, fromCents(Math.max(0, toCents(input.pagosProvisionalesEfectuados))), baseP.saldoFavorIvaAnterior, baseP.tipoCambioDofCierre, baseP.ptuPagadaEjercicio ?? 0);
  }
  return getAnnualTaxInputsRepo(companyId, ejercicio);
}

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
    .query(`
      SELECT m.poliza_id, m.account_id, m.cargo, m.abono, m.referencia, m.concepto, p.company_id, p.ejercicio, p.periodo, p.origin
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      WHERE p.company_id = ? AND (p.ejercicio <= ? OR (p.ejercicio = ? AND p.periodo = 1))
    `)
    .all(company.id, targetYear, targetYear + 1) as Array<{
      poliza_id: string; account_id: string; cargo: number; abono: number;
      referencia?: string | null; concepto?: string | null;
      company_id: string; ejercicio: number; periodo: number; origin?: string | null;
    }>;

  const joinedMovs = rawMovs.map((r) => ({
    poliza_id: r.poliza_id,
    account_id: r.account_id, cargo: r.cargo, abono: r.abono,
    referencia: r.referencia ?? null, concepto: r.concepto ?? null,
    polizas: { company_id: r.company_id, ejercicio: r.ejercicio, periodo: r.periodo, origin: r.origin ?? null }
  }));

  const { trialBalance, monthlyBalancesByPeriod } = buildAnnualMonthlyBalancesFromMovements(accounts, joinedMovs, targetYear);
  const assets = (db.query('SELECT * FROM fixed_assets WHERE company_id = ?').all(company.id) as FixedAssetDbRow[]).map(mapFixedAssetRow);
  const customInpcEntries = listCustomInpcEntriesSqlite(company.id);
  const cfdis = getCfdiDocuments(company.id);
  const isResicoPm = (company.regimenFiscal || '601').slice(0, 3) === '626' && company.rfc.trim().length !== 13;
  const xmlDeductedUuids = resolveAnnualXmlDeductedUuids(company, cfdis, targetYear);
  const fixedAssetsFiscalDeduction = computeAnnualFixedAssetFiscalDeduction(
    assets, targetYear, customInpcEntries, xmlDeductedUuids, isResicoPm
  );
  const disposedAssetsNetBookValue = computeDisposedAssetsBookValueOffset(assets, targetYear, xmlDeductedUuids);
  const taxRows = db
    .query('SELECT periodo, pagos_provisionales_anteriores, perdidas_fiscales_pendientes, override_pagos_anteriores FROM tax_parameters WHERE company_id = ? AND ejercicio = ? ORDER BY periodo DESC')
    .all(company.id, targetYear) as Array<{ periodo: number; pagos_provisionales_anteriores: number; perdidas_fiscales_pendientes: number; override_pagos_anteriores?: number | boolean | null }>;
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
