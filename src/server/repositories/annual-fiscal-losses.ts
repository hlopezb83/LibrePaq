import { db } from '../connection';
import { ensureDatabaseSchemaOnce, type SqliteDdlTarget } from '../db-ddl';
import { assertAccountingInvariant, fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import { getCompanyById } from './companies.repo';
import { assertPeriodOpen } from './period-locks.repo';

export function ensureAnnualAndInventoryTables(database: SqliteDdlTarget = db): void {
  ensureDatabaseSchemaOnce(database);
}

export function listFiscalLossesRepo(companyId: string, userId?: string | null): FiscalLossCarryforward[] {
  ensureAnnualAndInventoryTables(db);
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
  const rows = db
    .query<Record<string, unknown>, [string]>('SELECT * FROM fiscal_loss_carryforwards WHERE company_id = ? ORDER BY loss_year ASC')
    .all(companyId);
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
