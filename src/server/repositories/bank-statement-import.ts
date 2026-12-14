import { db } from '../connection';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import { getDefaultDateForPeriod } from '../../shared/date-utils';
import type { BankReconciliationResponse, Company } from '../../shared/types';
import { assertPeriodOpen } from './period-locks.repo';
import { bankLineDedupKey, validateBankLineAmounts } from './bank-reconciliation-helpers';
import { getBankReconciliation } from './bank-reconciliation-read';

let _insertBankLineStmt: ReturnType<typeof db.prepare> | null = null;

const insertBankLineStmt = {
  run: (...args: unknown[]) => {
    if (!_insertBankLineStmt) {
      _insertBankLineStmt = db.prepare(`
        INSERT INTO bank_statement_lines (
          id, company_id, account_id, fecha, ejercicio, periodo, referencia, descripcion, cargo_banco, abono_banco, matched_movement_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      `);
    }
    return (_insertBankLineStmt as { run: (...a: unknown[]) => unknown }).run(...args);
  }
};

export function addBankStatementLinesTransaction(
  company: Company,
  accountId: string,
  lines: ReadonlyArray<{
    fecha?: string;
    referencia?: string;
    descripcion?: string;
    cargoBanco?: number;
    abonoBanco?: number;
  }>
): BankReconciliationResponse | null {
  const defaultDate = getDefaultDateForPeriod(company.currentYear, company.currentPeriod);
  const bound = Math.min(lines.length, SAFETY_BOUNDS.MAX_CSV_ROWS);

  const periodPairs = new Set<string>();
  for (let i = 0; i < bound; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const lFecha = line.fecha || defaultDate;
    const lYear = parseInt(lFecha.slice(0, 4), 10) || company.currentYear;
    const lPeriod = parseInt(lFecha.slice(5, 7), 10) || company.currentPeriod;
    periodPairs.add(`${lYear}:${lPeriod}`);
  }
  if (periodPairs.size === 0) {
    assertPeriodOpen(company.id, company.currentYear, company.currentPeriod);
  } else {
    for (const pair of periodPairs) {
      const [y, p] = pair.split(':').map((v) => parseInt(v, 10));
      if (y && p) assertPeriodOpen(company.id, y, p);
    }
  }

  const tx = db.transaction(() => {
    const existingRows = db
      .query<{
      fecha: string;
      referencia: string;
      descripcion: string;
      cargo_banco: number;
      abono_banco: number;
    }, [string, string]>(
        'SELECT fecha, referencia, descripcion, cargo_banco, abono_banco FROM bank_statement_lines WHERE company_id = ? AND account_id = ?'
      )
      .all(company.id, accountId);

    const existingCounts = new Map<string, number>();
    for (const row of existingRows) {
      const key = bankLineDedupKey({
        fecha: row.fecha,
        referencia: row.referencia,
        descripcion: row.descripcion,
        cargoBanco: row.cargo_banco,
        abonoBanco: row.abono_banco
      });
      existingCounts.set(key, (existingCounts.get(key) ?? 0) + 1);
    }

    for (let i = 0; i < bound; i += 1) {
      const line = lines[i];
      if (!line) continue;
      const { cargo, abono } = validateBankLineAmounts(line.cargoBanco, line.abonoBanco);
      const lFecha = line.fecha || defaultDate;
      const lYear = parseInt(lFecha.slice(0, 4), 10) || company.currentYear;
      const lPeriod = parseInt(lFecha.slice(5, 7), 10) || company.currentPeriod;
      const ref = line.referencia || 'MOV-BANCO';
      const desc = line.descripcion || 'Movimiento en estado de cuenta bancario';

      const sigKey = bankLineDedupKey({
        fecha: lFecha,
        referencia: ref,
        descripcion: desc,
        cargoBanco: cargo,
        abonoBanco: abono
      });
      const remaining = existingCounts.get(sigKey) ?? 0;
      if (remaining > 0) {
        existingCounts.set(sigKey, remaining - 1);
        continue;
      }

      const id = `bsl_${crypto.randomUUID().slice(0, 8)}`;
      insertBankLineStmt.run(id, company.id, accountId, lFecha, lYear, lPeriod, ref, desc, cargo, abono);
    }
  });

  tx();
  return getBankReconciliation(company.id, accountId, company.currentYear, company.currentPeriod);
}
