import { expect, test } from 'bun:test';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import type { AccountWithBalance } from '../src/shared/types';
import { useAddCfdiManager } from '../src/views/cfdi/useAddCfdiManager';
import { makeCfdi } from './cfdi-escenarios';
import { company, fiscalClient } from './fiscal-bancos-escenarios';
import { exercise } from './fiscal-bancos-transiciones';

const expense = makeCfdi({ metodoPago: 'PUE' });
const credit = makeCfdi({
  id: 'compra-credito', uuid: 'aaaaaaaa-2222-4333-8111-111111111111', metodoPago: 'PPD', formaPago: '99'
});
const note = makeCfdi({
  id: 'nota', uuid: 'bbbbbbbb-2222-4333-8111-111111111111', tipoComprobante: 'E',
  metodoPago: 'PUE', uuidRelacionado: credit.uuid.toUpperCase(), subtotal: 250, ivaTrasladado: 40, total: 290
});

function accountingClient(isLocked = false) {
  const client = fiscalClient();
  const period = [company.id, company.currentYear, company.currentPeriod];
  const accounts: AccountWithBalance[] = BASE_COMPANY_ACCOUNTS.map(a => ({
    ...a, id: 'id-' + a.code, companyId: company.id, initialBalance: 0, initialBalanceComputed: 0,
    periodCharges: 0, periodCredits: 0, finalBalance: 0
  }));
  client.setQueryData(['accounts', ...period], accounts);
  client.setQueryData(['cfdis', company.id], [expense, credit, note]);
  client.setQueryData(['period-lock', ...period], { isLocked });
  return client;
}

test('Al cambiar de una compra de contado a una nota parcial sobre PPD se abona al gasto sin mover bancos', () => {
  const states = exercise(useAddCfdiManager, [
    s => s.openContabilizarModal(expense),
    s => s.openContabilizarModal(note)
  ], accountingClient());
  const purchase = states[1]!;
  expect(purchase.counterAccountCode).toStartWith('102-');
  expect(purchase.previewMovements).toContainEqual(expect.objectContaining({
    code: purchase.counterAccountCode, abono: 1160
  }));
  const adjustment = states[2]!;
  expect(adjustment.contabilizarCfdi?.uuid).toBe(note.uuid);
  expect(adjustment.operationAccountCode).toStartWith('601-');
  expect(adjustment.counterAccountCode).toStartWith('201-');
  const rows = adjustment.previewMovements;
  expect(rows.some(row => /^10[12]-/.test(row.code))).toBe(false);
  expect(rows).toContainEqual(expect.objectContaining({ code: adjustment.counterAccountCode, cargo: 290 }));
  expect(rows).toContainEqual(expect.objectContaining({ code: adjustment.operationAccountCode, abono: 250 }));
  expect(rows.reduce((sum, row) => sum + Math.round(row.cargo * 100), 0)).toBe(29000);
  expect(rows.reduce((sum, row) => sum + Math.round(row.abono * 100), 0)).toBe(29000);
});

test('Un periodo cerrado impide iniciar la contabilización incluso si hay cuentas disponibles', () => {
  const state = exercise(useAddCfdiManager, [s => s.openContabilizarModal(expense)], accountingClient(true))[1]!;
  expect(state.isPeriodLocked).toBe(true);
  expect(state.contabilizarCfdi).toBeNull();
  expect(state.operationAccountCode).toBe('');
  expect(state.counterAccountCode).toBe('');
  expect(state.previewMovements).toEqual([]);
});
