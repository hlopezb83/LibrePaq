import { db } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import { getAccounts } from './accounts.repo';
import { ensureBankN1MatchesTable } from './bank-n1.repo';
import { assertPeriodOpen } from './period-locks.repo';

export interface ReclassifyAccountInput {
  companyId: string;
  fromAccountId: string;
  toAccountId: string;
  ejercicio: number;
  periodFrom?: number;
  periodTo?: number;
}

export interface ReclassifyAccountResult {
  updatedMovementsCount: number;
  affectedPolizasCount: number;
}

/**
 * Reclasifica masivamente movimientos contables de una cuenta afectable origen
 * a una cuenta afectable destino dentro de un ejercicio y rango de periodos,
 * validando estrictamente que ningún periodo afectado tenga candado fiscal SAT.
 */
export function reclassifyAccountMovements(
  input: ReclassifyAccountInput
): ReclassifyAccountResult {
  assertAccountingInvariant(
    Boolean(input.companyId && input.fromAccountId && input.toAccountId),
    'INVALID_RECLASSIFY_PAYLOAD',
    'Debes seleccionar la empresa, cuenta origen y cuenta destino.'
  );
  assertAccountingInvariant(
    input.fromAccountId !== input.toAccountId,
    'SAME_ACCOUNT_RECLASSIFY',
    'La cuenta origen y la cuenta destino deben ser distintas.'
  );

  const accounts = getAccounts(input.companyId);
  const fromAcc = accounts.find((a) => a.id === input.fromAccountId);
  const toAcc = accounts.find((a) => a.id === input.toAccountId);

  assertAccountingInvariant(
    Boolean(fromAcc),
    'ACCOUNT_NOT_FOUND',
    'La cuenta origen no existe en el catálogo de esta empresa.'
  );
  assertAccountingInvariant(
    Boolean(toAcc),
    'ACCOUNT_NOT_FOUND',
    'La cuenta destino no existe en el catálogo de esta empresa.'
  );
  assertAccountingInvariant(
    Boolean(fromAcc?.isAffectable),
    'NON_AFFECTABLE_ACCOUNT',
    `La cuenta origen ${fromAcc?.code || ''} es acumuladora y no afectable.`
  );
  assertAccountingInvariant(
    Boolean(toAcc?.isAffectable),
    'NON_AFFECTABLE_ACCOUNT',
    `La cuenta destino ${toAcc?.code || ''} es acumuladora y no afectable.`
  );
  assertAccountingInvariant(
    (fromAcc?.currency || 'MXN') === (toAcc?.currency || 'MXN'),
    'CURRENCY_MISMATCH',
    `No se puede reclasificar entre cuentas de distinta moneda (${fromAcc?.currency || 'MXN'} vs ${toAcc?.currency || 'MXN'}).`
  );

  const pFrom = Math.max(1, Math.min(13, input.periodFrom ?? 1));
  const pTo = Math.max(pFrom, Math.min(13, input.periodTo ?? 13));

  const matchingRows = db
    .query<{
    movement_id: string;
    poliza_id: string;
    periodo: number;
  }, [string, number, number, number, string]>(
      `
      SELECT m.id as movement_id, m.poliza_id as poliza_id, p.periodo as periodo
      FROM poliza_movements m
      INNER JOIN polizas p ON p.id = m.poliza_id
      WHERE p.company_id = ?
        AND p.ejercicio = ?
        AND p.periodo >= ?
        AND p.periodo <= ?
        AND (p.origin IS NULL OR p.origin != 'CIERRE_ANUAL')
        AND m.account_id = ?
    `
    )
    .all(input.companyId, input.ejercicio, pFrom, pTo, fromAcc!.id);

  if (matchingRows.length === 0) {
    // Si el usuario acotó un periodo específico, validar igual si está bloqueado
    if (input.periodFrom !== undefined && input.periodTo !== undefined && pFrom === pTo) {
      assertPeriodOpen(input.companyId, input.ejercicio, pFrom);
    }
    return { updatedMovementsCount: 0, affectedPolizasCount: 0 };
  }

  const distinctPeriods = Array.from(new Set(matchingRows.map((r) => Number(r.periodo))));
  for (const per of distinctPeriods) {
    assertPeriodOpen(input.companyId, input.ejercicio, per);
  }

  const polizaIds = Array.from(new Set(matchingRows.map((r) => r.poliza_id)));
  const movementIds = matchingRows.map((r) => r.movement_id);
  // P1-08: la limpieza de cruces bancarios aplica a cualquier cuenta origen (no solo '102').
  ensureBankN1MatchesTable(db);

  const tx = db.transaction(() => {
    const movIds = new Set<string>(movementIds);
    const lineIds = new Set<string>();
    const ph = (n: number) => Array.from({ length: n }, () => '?').join(',');
    const qIds = (sql: string, args: string[]) =>
      (db.query<{ id?: string }, string[]>(sql).all(...args)).map((r) => r.id).filter((id): id is string => typeof id === 'string' && id.length > 0);

    for (let hop = 0; hop < 50; hop += 1) {
      const [prevL, prevM] = [lineIds.size, movIds.size];
      if (movIds.size > 0) {
        const mArr = Array.from(movIds);
        for (const id of qIds(`SELECT id FROM bank_statement_lines WHERE matched_movement_id IN (${ph(mArr.length)})`, mArr)) lineIds.add(id);
        for (const id of qIds(`SELECT bank_line_id AS id FROM bank_statement_matches WHERE movement_id IN (${ph(mArr.length)})`, mArr)) lineIds.add(id);
      }
      if (lineIds.size > 0) {
        const lArr = Array.from(lineIds);
        for (const id of qIds(`SELECT matched_movement_id AS id FROM bank_statement_lines WHERE id IN (${ph(lArr.length)}) AND matched_movement_id IS NOT NULL`, lArr)) movIds.add(id);
        for (const id of qIds(`SELECT movement_id AS id FROM bank_statement_matches WHERE bank_line_id IN (${ph(lArr.length)}) AND movement_id IS NOT NULL`, lArr)) movIds.add(id);
      }
      if (lineIds.size === prevL && movIds.size === prevM) break;
    }

    const lArr = Array.from(lineIds);
    const mArr = Array.from(movIds);
    if (lArr.length > 0) {
      for (const r of db.query<{ company_id: string; ejercicio: number; periodo: number }, string[]>(`SELECT company_id, ejercicio, periodo FROM bank_statement_lines WHERE id IN (${ph(lArr.length)})`).all(...lArr)) {
        assertPeriodOpen(r.company_id, Number(r.ejercicio), Number(r.periodo));
      }
    }
    if (mArr.length > 0) {
      for (const r of db.query<{ company_id: string; ejercicio: number; periodo: number }, string[]>(`SELECT DISTINCT p.company_id, p.ejercicio, p.periodo FROM poliza_movements pm INNER JOIN polizas p ON p.id = pm.poliza_id WHERE pm.id IN (${ph(mArr.length)})`).all(...mArr)) {
        assertPeriodOpen(r.company_id, Number(r.ejercicio), Number(r.periodo));
      }
    }
    if (lArr.length > 0) {
      for (const r of db.query<{ company_id: string; ejercicio: number; periodo: number }, string[]>(`SELECT DISTINCT p.company_id, p.ejercicio, p.periodo FROM bank_statement_matches bsm INNER JOIN polizas p ON p.id = bsm.poliza_id WHERE bsm.bank_line_id IN (${ph(lArr.length)})`).all(...lArr)) {
        assertPeriodOpen(r.company_id, Number(r.ejercicio), Number(r.periodo));
      }
    }

    if (lArr.length > 0) {
      db.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE id IN (${ph(lArr.length)})`).run(...lArr);
      db.prepare(`DELETE FROM bank_statement_matches WHERE bank_line_id IN (${ph(lArr.length)})`).run(...lArr);
    }
    if (mArr.length > 0) {
      db.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE matched_movement_id IN (${ph(mArr.length)})`).run(...mArr);
      db.prepare(`DELETE FROM bank_statement_matches WHERE movement_id IN (${ph(mArr.length)})`).run(...mArr);
    }

    const updStmt = db.prepare(
      'UPDATE poliza_movements SET account_id = ?, account_code = ?, account_name = ? WHERE id = ?'
    );
    for (const movId of movementIds) {
      updStmt.run(toAcc!.id, toAcc!.code, toAcc!.name, movId);
    }
  });
  tx();
  return {
    updatedMovementsCount: movementIds.length,
    affectedPolizasCount: polizaIds.length
  };
}
