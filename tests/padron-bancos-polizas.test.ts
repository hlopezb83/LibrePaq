import { expect, mock, test } from 'bun:test';
import { exercise } from './fiscal-bancos-transiciones';
import { baseAccounts, closed, custom, expense, mxn, payable, primary, registry, usd } from './padron-bancos-add-datos';
import { cambiarCuentaDePartida, cuentasParaPoliza, limpiarBancosDeCopia, validarBancosDePoliza } from '../src/views/polizas/bancosDePoliza';
import { useDraftPolizaMovements } from '../src/views/polizas/useDraftPolizaMovements';
import { usePolizasMutations } from '../src/views/polizas/usePolizasMutations';
import { usePedimentoForm } from '../src/views/polizas/usePedimentoForm';
import { appendBlankDraftMovement, buildInitialPolizaMovements } from '../src/views/polizas/polizaDirtyCheck';
import { createInitialTemplateDraftRows } from '../src/views/polizas/polizaTemplateHelpers';

const noop = () => {};
const fecha = '2026-10-14';
const row = { accountId: expense.id, referencia: 'Pedimento', concepto: 'Flete', cargo: 110, abono: 0 };
const foreign = { ...row, accountId: usd.id, cargoMe: 5.5, tipoCambio: 20 };
const verify = (entry: typeof row, day = fecha) =>
  validarBancosDePoliza('comp-1', day, registry, [entry]);

test('La cuenta se valida otra vez al guardar, incluso con divisa o vigencia obsoletas', () => {
  for (const day of ['2026-10-01', '2026-10-31']) {
    expect(cuentasParaPoliza(registry, day)).toContain(usd);
    verify(foreign, day);
  }
  for (const day of ['2026-09-30', '2026-11-01']) {
    expect(cuentasParaPoliza(registry, day)).not.toContain(mxn);
    expect(() => verify(foreign, day)).toThrow(/habilitada/);
  }
  for (const accountId of ['', primary.id, closed.id]) {
    expect(() => verify({ ...row, accountId })).toThrow(/habilitada/);
  }
  for (const entry of [{ tipoCambio: NaN }, { tipoCambio: 1 }, { cargoMe: 0 }, { abonoMe: 2 }, { cargo: 110.01 }]) {
    expect(() => verify({ ...foreign, ...entry })).toThrow(/USD/);
  }
  const outgoing = { ...foreign, abonoMe: 5.5, cargoMe: 0, cargo: 0, abono: 110 };
  verify(outgoing);
  verify(row);
  verify({ ...row, accountId: custom.id });
  expect(() => validarBancosDePoliza('otra', fecha, registry, [row])).toThrow(/habilitada/);
  validarBancosDePoliza('comp-1', fecha, baseAccounts, [{ ...row, accountId: primary.id }]);
  expect(cuentasParaPoliza(baseAccounts, fecha)).toBe(baseAccounts);
});

test('Duplicar conserva importes pero no arrastra datos sensibles del banco ni la cuenta', () => {
  const source = [row, { ...foreign, accountDest: 'simulada', bankCodeOri: '001' }];
  const copy = limpiarBancosDeCopia(source, registry);
  expect(copy[0]).toBe(row);
  expect(copy[1]).toMatchObject({ accountId: '', cargo: 110 });
  for (const key of ['bankCodeOri', 'accountDest', 'tipoCambio', 'cargoMe']) expect(copy[1]).not.toHaveProperty(key);
  expect(limpiarBancosDeCopia(source, baseAccounts)).toBe(source);
  expect(buildInitialPolizaMovements([mxn, usd]).map(m => m.accountId)).toEqual(['', '']);
  expect(createInitialTemplateDraftRows([mxn, usd]).map(m => m.accountCode)).toEqual(['', '']);
  expect(appendBlankDraftMovement(source, [mxn], 'Flete').at(-1)?.accountId).toBe('');
});

test('Cambiar de auxiliar limpia divisa y datos bancarios sin romper el vínculo con el documento', () => {
  const source = { ...foreign, accountDest: 'simulada', bankCodeOri: '001', cfdiUuid: 'referencia' };
  const switched = cambiarCuentaDePartida(source, custom.id, registry);
  expect(switched).toMatchObject({ cargo: 110, accountId: custom.id, cfdiUuid: 'referencia' });
  for (const key of ['bankCodeOri', 'accountDest', 'tipoCambio', 'cargoMe']) expect(switched).not.toHaveProperty(key);
  expect(cambiarCuentaDePartida(source, usd.id, registry)).toBe(source);
  expect(cambiarCuentaDePartida(source, primary.id, baseAccounts).cargoMe).toBe(5.5);
  expect(cambiarCuentaDePartida(row, payable.id, registry)).toEqual({ ...row, accountId: payable.id });
});

test('Plantillas rápidas, guardadas y cuadre piden una elección, incluso si la plantilla ya tenía banco', () => {
  const [, expenseTpl, taxes, , balanced, saved] = exercise(() => useDraftPolizaMovements(registry, 1, noop, noop), [
    s => s.applyQuickTemplate('GASTO_16'), s => s.applyQuickTemplate('PAGO_IMPUESTOS'),
    s => s.setMovements([row]), s => s.autoBalanceDifference(),
    s => s.applySavedTemplate({ id: '1', companyId: 'comp-1', tipo: 'EGRESO', name: 'Pago', conceptoDefault: '',
      movementsJson: [{ accountCode: expense.code, cargoFixed: 500 }, { accountCode: custom.code, abonoFixed: 500 }] })
  ]);
  for (const state of [expenseTpl, taxes, balanced, saved]) {
    expect(state?.movements.at(-1)?.accountId).toBe('');
    expect(state?.isBalanced).toBeTrue();
  }
  expect(saved?.movements[0]?.accountId).toBe(expense.id);
  const [, legacy] = exercise(() => useDraftPolizaMovements(baseAccounts, 1, noop, noop), [s => s.applyQuickTemplate('GASTO_16')]);
  expect(legacy?.movements.at(-1)?.accountId).toBe(primary.id);
});

test('Pedimentos admite banco MXN o agente, sin opción automática ni confirmación de cuentas inválidas', () => {
  const save = mock(() => {});
  const params = { isOpen: true, currentYear: 2026, currentPeriod: 10, accounts: registry, onSavePoliza: save };
  const [initial] = exercise(() => usePedimentoForm(params), [
    s => { s.setAduana('12'); s.setPatente('1234'); s.setConsecutivo('1234567'); s.setIvaPagadoRaw('123'); },
    s => { s.handleConfirm(); s.setCuentaBancoId(usd.id); },
    s => { s.handleConfirm(); s.setCuentaBancoId(custom.id); },
    s => { s.handleConfirm(); s.setFecha('2026-11-05'); },
    s => s.handleConfirm()
  ]);
  expect(initial?.cuentaBancoId).toBe('');
  expect(initial?.bankAccounts).toContain(custom);
  expect(initial?.bankAccounts.map(a => a.id)).toContain(payable.id);
  expect(initial?.bankAccounts).not.toContain(usd);
  expect(initial?.taxAccounts).not.toContain(custom);
  expect(save).toHaveBeenCalledTimes(1);
  const [legacy] = exercise(() => usePedimentoForm({ ...params, accounts: baseAccounts }), []);
  expect(legacy?.cuentaBancoId).toBe(primary.id);
});

test('Las mutaciones no alcanzan la API con banco genérico del catálogo', async () => {
  const [s] = exercise(() => usePolizasMutations({
    activeCompanyId: 'comp-1', currentYear: 2026, currentPeriod: 10, isPeriodLocked: false, isPeriod13Locked: false,
    editingPolizaId: null, tipo: 'DIARIO', fecha, concepto: 'Pago', cfdiUuid: '', polizas: [],
    movements: [row, { ...row, accountId: primary.id, cargo: 0, abono: 110 }],
    accounts: registry, setFormError: noop, setConfirmDeleteId: noop
  }), []);
  await expect(s!.savePolizaMutation.mutateAsync()).rejects.toThrow(/habilitada/);
  await expect(s!.createPedimentoMutation.mutateAsync({ tipo: 'EGRESO', fecha, concepto: 'Pago', movements: [
    { accountCode: expense.code, concepto: 'Flete', cargo: 110, abono: 0 },
    { accountCode: primary.code, concepto: 'Bancos', cargo: 0, abono: 110 }
  ] })).rejects.toThrow(/habilitada/);
});
