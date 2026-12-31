import { expect, spyOn, test } from 'bun:test';
import { account, book, withBooks } from './repositorios-escenarios';
import { addBankStatementLinesTransaction, getBankReconciliation, manualMatchBankLineTransaction,
  unmatchBankLineTransaction } from '../src/server/repositories/bank.repo';
import { guestDemoApi as demo } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { supabaseBank } from '../src/lib/supabase/supabase-bank';
import { SAMPLE_ACCOUNT, SAMPLE_RECON } from './fiscal-bancos-datos';
import { withLocalQueries } from './supabase-lecturas-locales';

const deposit = { fecha: '2026-10-08', descripcion: 'Transferencia', referencia: 'REF-01', cargoBanco: 0, abonoBanco: 100 };
const tolerance = 'El importe bancario y el movimiento contable deben coincidir (tolerancia ±$0.05).';
const cases = [
  { amount: 100.05, withdrawal: false, failure: '' },
  { amount: 100.06, withdrawal: false, failure: tolerance },
  { amount: 99.95, withdrawal: true, failure: '' },
  { amount: 99.94, withdrawal: true, failure: tolerance },
  { amount: 100, withdrawal: true, failure: 'El signo del movimiento contable' }
];

for (const { amount, withdrawal, failure } of cases) {
  const line = withdrawal ? { ...deposit, cargoBanco: 100, abonoBanco: 0 } : deposit;
  const debit = !withdrawal || amount === 100;
  const description = (withdrawal ? 'retiro' : 'depósito') + ' de $100 contra ' + (debit ? 'cargo' : 'abono') + ' de $' + amount;

  test('SQLite conserva la línea y el cruce al consultar otra vez, ' + description, () => withBooks(company => {
    const bank = account(company, '102').id;
    const journal = book(company, debit ? '102' : '101', debit ? '101' : '102', amount);
    const movement = journal.movements.find(m => m.accountId === bank)!;
    const row = addBankStatementLinesTransaction(company, bank, [line])!.statementLines[0]!;
    const read = () => getBankReconciliation(company.id, bank, 2026, 10)!;
    const match = () => manualMatchBankLineTransaction(row.id, movement.id);
    if (failure) {
      expect(match).toThrow(failure);
      expect(read().statementLines).toEqual([row]);
    } else {
      const result = match();
      expect(result.matched).toBe(true);
      expect(result.reconciliation).toEqual(read());
      expect(read().statementLines[0]?.matchedMovementId).toBe(movement.id);
      expect(match).toThrow('ya está conciliada');
      unmatchBankLineTransaction(row.id);
      expect(read().statementLines).toEqual([row]);
    }
  }));

  test('Nube valida signo y centavos antes de escribir y volver a consultar, ' + description, async () => {
    const { companyId, id: accountId } = SAMPLE_ACCOUNT;
    const writes: unknown[] = [];
    const refresh = spyOn(supabaseBank, 'getBankReconciliation').mockResolvedValue(SAMPLE_RECON);
    try {
      await withLocalQueries((url, init) => {
        const params = url.searchParams;
        if (init?.method !== 'GET') {
          writes.push([init?.method, url.pathname.split('/').pop(), params.get('id'), params.get('company_id'),
            params.get('matched_movement_id'), JSON.parse(String(init?.body))]);
          return new Response(null, { status: 204 });
        }
        if (url.pathname.endsWith('/bank_statement_lines') && params.get('id') === 'eq.linea') {
          return Response.json([{ company_id: companyId, account_id: accountId, ejercicio: 2026, periodo: 10,
            matched_movement_id: null, cargo_banco: line.cargoBanco, abono_banco: line.abonoBanco }]);
        }
        if (url.pathname.endsWith('/poliza_movements')) {
          return Response.json([{ id: 'mov', poliza_id: 'asiento', account_id: accountId,
            cargo: debit ? amount : 0, abono: debit ? 0 : amount, polizas: { company_id: companyId, ejercicio: 2026, periodo: 10 } }]);
        }
        return Response.json([]);
      }, async () => {
        const match = supabaseBank.manualMatchBankLine('linea', 'mov');
        if (failure) {
          await expect(match).rejects.toThrow(failure);
          expect(writes).toEqual([]);
          expect(refresh).not.toHaveBeenCalled();
        } else {
          expect(await match).toEqual({ matched: true, reconciliation: SAMPLE_RECON });
          expect(writes).toEqual([['PATCH', 'bank_statement_lines', 'eq.linea', 'eq.' + companyId, 'is.null', { matched_movement_id: 'mov' }]]);
          expect(refresh.mock.calls).toEqual([[companyId, accountId, 2026, 10]]);
        }
      });
    } finally { refresh.mockRestore(); }
  });

  test('Demo mantiene su aceptación independiente de signo e importe, ' + description, async () => {
    resetGuestDemoState();
    try {
      const { companies, accounts, bankLines } = getGuestDemoState();
      const companyId = companies[0]!.id;
      const bank = bankLines.find(l => l.companyId === companyId)!.accountId;
      const other = accounts.find(a => a.companyId === companyId && a.isAffectable && a.id !== bank)!;
      const journal = await demo.createPoliza({ companyId, tipo: 'DIARIO', fecha: line.fecha, concepto: description,
        movements: [
          { accountId: bank, cargo: debit ? amount : 0, abono: debit ? 0 : amount },
          { accountId: other.id, cargo: debit ? 0 : amount, abono: debit ? amount : 0 }
        ] });
      const movement = journal.movements.find(m => m.accountId === bank)!;
      await demo.addBankStatementLines({ companyId, accountId: bank, lines: [line] });
      const row = bankLines.at(-1)!;
      const result = await demo.manualMatchBankLine(row.id, movement.id);
      expect(result.matched).toBe(true);
      expect(row.matchedMovementId).toBe(movement.id);
      const fresh = await demo.getBankReconciliation(companyId, bank, 2026, 10);
      expect(fresh).toEqual(result.reconciliation);
      expect(fresh.statementLines.find(l => l.id === row.id)?.matchedMovementId).toBe(movement.id);
      await demo.unmatchBankLine(row.id);
      expect(row.matchedMovementId).toBeNull();
    } finally { resetGuestDemoState(); }
  });
}

test('Importación demo valida cada renglón, conserva los anteriores y trata NaN como cero', async () => {
  resetGuestDemoState();
  try {
    const { bankLines } = getGuestDemoState();
    const { companyId, accountId } = bankLines[0]!;
    const initial = bankLines.length;
    const add = (...lines: typeof deposit[]) => demo.addBankStatementLines({ companyId, accountId, lines });
    await expect(add({ ...deposit, cargoBanco: NaN, abonoBanco: 10.126 }, { ...deposit, abonoBanco: -1 })).rejects.toThrow('mayores o iguales a cero');
    await expect(add({ ...deposit, abonoBanco: 0.001 })).rejects.toThrow('importe mayor a cero');
    await expect(add({ ...deposit, cargoBanco: 1 })).rejects.toThrow('simultáneos');
    expect(bankLines.slice(initial)).toMatchObject([{ ...deposit, abonoBanco: 10.13 }]);
    await expect(demo.extractBankPdfStatement()).rejects.toThrow('DEMO_SANDBOX_UNSUPPORTED');
  } finally { resetGuestDemoState(); }
});
