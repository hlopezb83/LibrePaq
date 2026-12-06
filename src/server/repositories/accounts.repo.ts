import { db, mapAccountRow, type AccountDbRow } from '../connection';
import { seedAccountsForCompanyOnDb } from '../seed-data';
import { assertPeriodOpen } from './period-locks.repo';
import {
  assertAccountingInvariant,
  normalizeAccountInitialBalance,
  toCents,
  validateAccountHierarchy
} from '../../shared/accounting-engine';
import type {
  Account,
  AccountNature,
  AccountType
} from '../../shared/types';
import {
  batchImportAccountsCatalogHelper,
  checkCatalogReplaceEligibilitySqlite,
  replaceCompanyCatalogAtomic
} from './accounts-catalog-replace';

export { checkCatalogReplaceEligibilitySqlite, replaceCompanyCatalogAtomic };

export function seedAccountsForCompany(companyId: string, scale = 1): Map<string, string> {
  return seedAccountsForCompanyOnDb(db, companyId, scale);
}

export function assertNoLockedPeriodsSqlite(companyId: string): void {
  const lockedRow = db
    .query(
      'SELECT ejercicio, periodo FROM period_locks WHERE company_id = ? AND is_locked = 1 ORDER BY ejercicio ASC, periodo ASC LIMIT 1'
    )
    .get(companyId) as { ejercicio: number; periodo: number } | null;
  if (lockedRow) {
    assertPeriodOpen(companyId, Number(lockedRow.ejercicio), Number(lockedRow.periodo));
  }
}

export function getAccounts(companyId: string): Account[] {
  const rows = db
    .query('SELECT * FROM accounts WHERE company_id = ? ORDER BY code ASC')
    .all(companyId) as AccountDbRow[];
  return rows.map(mapAccountRow);
}

export function createAccountRecord(input: {
  companyId: string;
  code: string;
  name: string;
  parentCode: string | null;
  type: AccountType;
  nature: AccountNature;
  level: number;
  isAffectable: boolean;
  satGroupCode: string;
  currency?: 'MXN' | 'USD';
  initialBalance: number;
}): { id: string; code: string; name: string } {
  const accounts = getAccounts(input.companyId);
  const duplicate = accounts.find((a) => a.code === input.code);
  assertAccountingInvariant(
    duplicate === undefined,
    'DUPLICATE_ACCOUNT_CODE',
    `Ya existe una cuenta con el código ${input.code}.`
  );
  if (toCents(input.initialBalance) !== 0) {
    assertNoLockedPeriodsSqlite(input.companyId);
  }

  // NASA Power of 10 - Reglas 1 y 2 (H-11): Verificar jerarquía sin ciclos y <= 5 niveles
  const hierarchy = validateAccountHierarchy(accounts, input.parentCode, input.code);
  const resolvedLevel = input.parentCode ? hierarchy.level : input.level;

  if (input.parentCode) {
    const parentAcc = accounts.find((a) => a.code === input.parentCode);
    if (parentAcc && parentAcc.isAffectable) {
      const movCountRow = db
        .query('SELECT COUNT(*) as c FROM poliza_movements WHERE account_id = ?')
        .get(parentAcc.id) as { c: number } | null;
      const hasMovs = (movCountRow?.c ?? 0) > 0 || toCents(parentAcc.initialBalance) !== 0;
      assertAccountingInvariant(
        !hasMovs,
        'PARENT_ACCOUNT_HAS_MOVEMENTS',
        `La cuenta padre ${parentAcc.code} es afectable y ya tiene movimientos o saldo inicial. Conviértela en acumuladora no afectable o elige otra cuenta padre.`
      );
      db.prepare('UPDATE accounts SET is_affectable = 0 WHERE id = ?').run(parentAcc.id);
    }
  }

  const id = `${input.companyId}_${input.code}`;
  const currency = input.currency === 'USD' ? 'USD' : 'MXN';
  db.prepare(`
    INSERT INTO accounts (
      id, company_id, code, name, parent_code, type, nature, level, is_affectable, sat_group_code, currency, initial_balance
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.companyId,
    input.code,
    input.name,
    input.parentCode,
    input.type,
    input.nature,
    resolvedLevel,
    input.isAffectable ? 1 : 0,
    input.satGroupCode,
    currency,
    normalizeAccountInitialBalance(input.initialBalance, input.type)
  );

  return { id, code: input.code, name: input.name };
}

export function updateAccountRecord(
  id: string,
  input: {
    name: string;
    satGroupCode: string;
    nature: AccountNature;
    type: AccountType;
    currency?: 'MXN' | 'USD';
    initialBalance: number;
  }
): boolean {
  const existing = db
    .prepare('SELECT company_id, initial_balance, nature, type, currency FROM accounts WHERE id = ?')
    .get(id) as { company_id: string; initial_balance: number; nature: string; type: string; currency: string } | undefined;
  const resolvedCurrency = input.currency === 'USD' ? 'USD' : input.currency === 'MXN' ? 'MXN' : (existing?.currency === 'USD' ? 'USD' : 'MXN');
  if (existing) {
    const isBalanceDiff = toCents(existing.initial_balance) !== toCents(input.initialBalance);
    const isNatureDiff = existing.nature !== input.nature;
    const isTypeDiff = existing.type !== input.type;
    const isCurrencyDiff = input.currency !== undefined && existing.currency !== input.currency;
    if (isNatureDiff || isTypeDiff || isCurrencyDiff) {
      const movRow = db
        .query('SELECT COUNT(*) as c FROM poliza_movements WHERE account_id = ?')
        .get(id) as { c: number } | null;
      assertAccountingInvariant(
        (movRow?.c ?? 0) === 0,
        'ACCOUNT_HAS_MOVEMENTS',
        isCurrencyDiff && !isNatureDiff && !isTypeDiff
          ? 'No se puede cambiar la moneda de una cuenta que ya tiene movimientos contables registrados.'
          : 'No se puede cambiar la naturaleza, rubro o moneda de una cuenta que ya tiene movimientos contables registrados.'
      );
    }
    if (isBalanceDiff || isNatureDiff || isTypeDiff || isCurrencyDiff) {
      assertNoLockedPeriodsSqlite(existing.company_id);
    }
  }

  const tx = db.transaction(() => {
    const res = db
      .prepare(`
        UPDATE accounts
        SET name = ?, sat_group_code = ?, nature = ?, type = ?, currency = ?, initial_balance = ?
        WHERE id = ?
      `)
      .run(
        input.name,
        input.satGroupCode,
        input.nature,
        input.type,
        resolvedCurrency,
        normalizeAccountInitialBalance(input.initialBalance, input.type),
        id
      );
    if (res.changes === 0) return false;
    db.prepare(`
      UPDATE poliza_movements
      SET account_name = ?
      WHERE account_id = ?
        AND NOT EXISTS (
          SELECT 1
          FROM polizas p
          INNER JOIN period_locks pl
            ON pl.company_id = p.company_id
           AND pl.ejercicio = p.ejercicio
           AND pl.periodo = p.periodo
          WHERE p.id = poliza_movements.poliza_id
            AND pl.is_locked = 1
        )
    `).run(input.name, id);
    return true;
  });
  return tx();
}

export function deleteAccountRecord(
  id: string
): { deleted: boolean; hasMovements: boolean; hasChildren?: boolean; hasInitialBalance?: boolean; hasBankLines?: boolean } {
  const hasMovs = db
    .query('SELECT COUNT(*) as c FROM poliza_movements WHERE account_id = ?')
    .get(id) as { c: number } | null;
  if (hasMovs && hasMovs.c > 0) {
    return { deleted: false, hasMovements: true };
  }
  const hasBankLines = db
    .query('SELECT COUNT(*) as c FROM bank_statement_lines WHERE account_id = ?')
    .get(id) as { c: number } | null;
  if (hasBankLines && hasBankLines.c > 0) {
    return { deleted: false, hasMovements: true, hasBankLines: true };
  }
  const accRow = db
    .query('SELECT company_id, code, initial_balance FROM accounts WHERE id = ?')
    .get(id) as { company_id: string; code: string; initial_balance: number } | null;
  if (accRow) {
    assertNoLockedPeriodsSqlite(accRow.company_id);
    if (toCents(accRow.initial_balance) !== 0) {
      return { deleted: false, hasMovements: true, hasInitialBalance: true };
    }
    const childRow = db
      .query('SELECT COUNT(*) as c FROM accounts WHERE company_id = ? AND parent_code = ?')
      .get(accRow.company_id, accRow.code) as { c: number } | null;
    if (childRow && childRow.c > 0) {
      return { deleted: false, hasMovements: false, hasChildren: true };
    }
  }
  const res = db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  return { deleted: res.changes > 0, hasMovements: false };
}

export function batchImportAccountsCatalog(
  companyId: string,
  rows: ReadonlyArray<{
    code: string;
    name: string;
    parentCode?: string | null;
    type?: AccountType;
    nature?: AccountNature;
    level?: number;
    satGroupCode?: string;
    isAffectable?: boolean;
    currency?: 'MXN' | 'USD';
    initialBalance?: number;
  }>
): { importedCount: number; updatedCount: number } {
  return batchImportAccountsCatalogHelper(companyId, getAccounts(companyId), rows);
}
