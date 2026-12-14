import { db } from '../connection';
import { assertAccountingInvariant, fromCents, normalizeAccountInitialBalance, toCents } from '../../shared/accounting-engine';
import { inferAccountNatureFromCode, inferAccountTypeFromCode, normalizeParentCode, validateAccountParentGraph } from '../../shared/catalogs/account-classification';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { Account, AccountNature, AccountType } from '../../shared/types';
import { assertPeriodOpen } from './period-locks.repo';

export function assertNoLockedPeriodsOnSqlite(companyId: string): void {
  const lockedRow = db
    .query(
      'SELECT ejercicio, periodo FROM period_locks WHERE company_id = ? AND is_locked = 1 ORDER BY ejercicio ASC, periodo ASC LIMIT 1'
    )
    .get(companyId) as { ejercicio: number; periodo: number } | null;
  if (lockedRow) {
    assertPeriodOpen(companyId, Number(lockedRow.ejercicio), Number(lockedRow.periodo));
  }
}

export function batchImportAccountsCatalogHelper(
  companyId: string,
  existingAccounts: Account[],
  rows: ReadonlyArray<{
    code: string; name: string; parentCode?: string | null; type?: AccountType;
    nature?: AccountNature; level?: number; satGroupCode?: string;
    isAffectable?: boolean; currency?: 'MXN' | 'USD'; initialBalance?: number;
  }>
): { importedCount: number; updatedCount: number } {
  const bound = Math.min(rows.length, SAFETY_BOUNDS.MAX_CSV_ROWS);
  let importedCount = 0;
  let updatedCount = 0;

  const upsertAcc = db.prepare(`
    INSERT INTO accounts (
      id, company_id, code, name, parent_code, type, nature, level, is_affectable, sat_group_code, currency, initial_balance
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, code) DO UPDATE SET
      name = excluded.name, parent_code = excluded.parent_code, type = excluded.type,
      nature = excluded.nature, level = excluded.level, is_affectable = excluded.is_affectable,
      sat_group_code = excluded.sat_group_code, currency = excluded.currency, initial_balance = excluded.initial_balance
  `);

  const existingByCode = new Map(existingAccounts.map((a) => [a.code, a]));
  const parentCodesWithChildren = new Set<string>();
  for (const a of existingAccounts) {
    const p = normalizeParentCode(a.code, a.parentCode);
    if (p) parentCodesWithChildren.add(p);
  }
  for (let i = 0; i < bound; i += 1) {
    const p = normalizeParentCode(rows[i]?.code ?? '', rows[i]?.parentCode);
    if (p) parentCodesWithChildren.add(p);
  }
  const preexistingCodes = new Set(existingByCode.keys());
  const graph = new Map<string, { code: string; parentCode: string | null; level?: number }>(
    existingAccounts.map((a) => [a.code, { code: a.code, parentCode: normalizeParentCode(a.code, a.parentCode), level: a.level }])
  );
  const touchedCodes = new Set<string>();
  let checkedAllLocks = false;

  const tx = db.transaction(() => {
    for (let i = 0; i < bound; i += 1) {
      const r = rows[i];
      if (!r || !r.code || !r.name) continue;
      const code = r.code.trim();
      const rawSat = r.satGroupCode?.trim() || undefined;
      const inferredType: AccountType = r.type || inferAccountTypeFromCode(code, undefined, rawSat);
      const inferredNature: AccountNature = inferAccountNatureFromCode(inferredType, r.nature, code, rawSat);
      const segments = code.split('-');
      const inferredLevel =
        segments.length <= 1
          ? 1
          : Math.max(
              1,
              Math.min(
                SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL,
                segments.filter((seg) => !/^0+$/.test(seg)).length
              )
            );
      const level =
        r.level !== undefined && Number.isInteger(r.level) && r.level >= 1 && r.level <= SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL
          ? r.level
          : inferredLevel;
      const satGroupCode = rawSat || code.slice(0, 3);
      const normalizedInitBal = normalizeAccountInitialBalance(Number(r.initialBalance ?? 0), inferredType);
      const nextBalCents = toCents(normalizedInitBal);

      const prev = existingByCode.get(code);
      const currency: 'MXN' | 'USD' = r.currency === 'USD' ? 'USD' : r.currency === 'MXN' ? 'MXN' : (prev?.currency ?? 'MXN');
      let hasMovements = false;
      if (prev) {
        const movRow = db
          .query('SELECT COUNT(*) as c FROM poliza_movements WHERE account_id = ?')
          .get(prev.id) as { c: number } | null;
        hasMovements = (movRow?.c ?? 0) > 0;
        const diffBal = toCents(prev.initialBalance) !== nextBalCents;
        const diffNat = prev.nature !== inferredNature;
        const diffType = prev.type !== inferredType;
        const diffCur = prev.currency !== currency;
        if (diffNat || diffType || diffCur) {
          assertAccountingInvariant(
            !hasMovements,
            'ACCOUNT_HAS_MOVEMENTS',
            `No se puede cambiar la naturaleza, rubro o moneda de la cuenta ${code} porque ya tiene movimientos contables registrados.`
          );
        }
        if ((diffBal || diffNat || diffType || diffCur) && !checkedAllLocks) {
          assertNoLockedPeriodsOnSqlite(companyId);
          checkedAllLocks = true;
        }
      } else if (nextBalCents !== 0 && !checkedAllLocks) {
        assertNoLockedPeriodsOnSqlite(companyId);
        checkedAllLocks = true;
      }

      const incomingParent = normalizeParentCode(code, r.parentCode);
      const resolvedParentCode = incomingParent ?? normalizeParentCode(code, prev?.parentCode);
      if (resolvedParentCode && resolvedParentCode !== (prev?.parentCode ?? null) && preexistingCodes.has(resolvedParentCode)) {
        const parent = existingByCode.get(resolvedParentCode);
        const parentMov = parent
          ? (db.query('SELECT COUNT(*) as c FROM poliza_movements WHERE account_id = ?').get(parent.id) as { c: number } | null)
          : null;
        assertAccountingInvariant(
          (parentMov?.c ?? 0) === 0,
          'PARENT_HAS_MOVEMENTS',
          `No se puede crear la subcuenta ${code} bajo ${resolvedParentCode} porque la cuenta padre ya tiene movimientos contables.`
        );
        assertAccountingInvariant(
          !parent || toCents(parent.initialBalance) === 0,
          'PARENT_HAS_INITIAL_BALANCE',
          `No se puede crear la subcuenta ${code} bajo ${resolvedParentCode} porque la cuenta padre tiene saldo inicial.`
        );
      }
      graph.set(code, { code, parentCode: resolvedParentCode, level });
      touchedCodes.add(code);
      const isAffectable = parentCodesWithChildren.has(code)
        ? false
        : hasMovements
          ? true
          : r.isAffectable !== undefined
            ? r.isAffectable
            : prev
              ? prev.isAffectable
              : level >= 3;

      upsertAcc.run(
        `${companyId}_${code}`, companyId, code, r.name.trim(), resolvedParentCode,
        inferredType, inferredNature, level, isAffectable ? 1 : 0, satGroupCode,
        currency, fromCents(nextBalCents)
      );

      if (prev) {
        updatedCount += 1;
      } else {
        importedCount += 1;
        existingByCode.set(code, {
          id: `${companyId}_${code}`, companyId, code, name: r.name.trim(),
          parentCode: resolvedParentCode, type: inferredType, nature: inferredNature,
          level, isAffectable, satGroupCode, currency, initialBalance: fromCents(nextBalCents)
        });
      }
    }
    const issues = validateAccountParentGraph([...graph.values()], { onlyCodes: touchedCodes });
    assertAccountingInvariant(
      issues.length === 0,
      'INVALID_ACCOUNT_HIERARCHY',
      issues.map((x) => x.message).join(' ')
    );
  });

  tx();
  return { importedCount, updatedCount };
}
