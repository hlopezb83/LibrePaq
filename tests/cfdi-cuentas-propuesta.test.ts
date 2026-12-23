import { expect, mock, spyOn, test } from 'bun:test';
import { toast } from 'sonner';
import { localApiClient } from '../src/lib/api-client';
import * as review from '../src/lib/bank-review';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import type { AccountWithBalance } from '../src/shared/types';
import { useAddCfdiManager } from '../src/views/cfdi/useAddCfdiManager';
import { useAddCfdiScope } from '../src/views/cfdi/useAddCfdiScope';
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

test('La propuesta de REP obtiene el XML faltante y advierte si falla la lectura', async () => {
  const read = mock<typeof localApiClient.getCfdiXml>().mockResolvedValueOnce('<Comprobante/>')
    .mockRejectedValueOnce(Error('No disponible'));
  const spies = [localApiClient, supabaseCloudApi].map(api => spyOn(api, 'getCfdiXml').mockImplementation(read));
  const error = spyOn(toast, 'error').mockReturnValue('error');
  try {
    const state = exercise(useAddCfdiManager, [], accountingClient())[0]!;
    const rep = makeCfdi({ id: 'rep', tipoComprobante: 'P', xmlRaw: '' });
    await state.openContabilizarModal(rep);
    expect(error).not.toHaveBeenCalled();
    await state.openContabilizarModal({ ...rep, id: 'rep2' });
    expect(read.mock.calls.map(c => c[0])).toEqual(['rep', 'rep2']);
    expect(error.mock.calls[0]?.[0]).toBe('Falta el XML del REP');
  } finally {
    for (const spy of [...spies, error]) spy.mockRestore();
  }
});

test('Una empresa ajena al piloto conserva la contracuenta original sin recibir la configuración de otra empresa', () => {
  const client = accountingClient();
  client.setQueryData(['erp27-add', company.id, '/OWNER/false'], false);
  const [, legacy] = exercise(useAddCfdiManager, [s => s.openContabilizarModal(expense)], client);
  expect(legacy?.addPilot).toBe(false);
  expect(legacy?.counterAccountCode).toStartWith('102-');
  expect(legacy?.previewMovements.length).toBeGreaterThan(1);
  const pilot = accountingClient();
  pilot.setQueryData(['erp27-add', company.id, '/OWNER/false'], true);
  const [, scoped] = exercise(useAddCfdiManager, [s => s.openContabilizarModal(expense)], pilot);
  expect(scoped?.counterAccountCode).toBe('');
  expect(scoped?.previewMovements).toEqual([]);
});

test('La vista en nube espera la autorización y descarta un permiso anterior si falla la consulta', async () => {
  const mode = spyOn(review, 'checkReviewMode').mockReturnValue(true);
  const queryKey = ['erp27-add', company.id, '/OWNER/false'];
  const open = (client = accountingClient()) => {
    client.setQueryDefaults(queryKey, { staleTime: Infinity });
    return exercise(useAddCfdiManager, [s => s.openContabilizarModal(expense)], client)[1]!;
  };
  try {
    expect(open()).toMatchObject({ addPilot: false, isWriteBlocked: true, contabilizarCfdi: null });
    const legacy = accountingClient();
    legacy.setQueryData(queryKey, false);
    expect(open(legacy)).toMatchObject({ addPilot: false, isWriteBlocked: false, counterAccountCode: expect.stringMatching(/^102-/) });
    const pilot = accountingClient();
    pilot.setQueryData(queryKey, true);
    expect(open(pilot)).toMatchObject({ addPilot: true, isWriteBlocked: false, counterAccountCode: '' });
    const failed = accountingClient();
    failed.setQueryData(queryKey, true);
    await expect(failed.fetchQuery({ queryKey, staleTime: 0, queryFn: async () => { throw Error('Sin acceso'); } }))
      .rejects.toThrow('Sin acceso');
    expect(open(failed)).toMatchObject({ addPilot: false, isWriteBlocked: true, contabilizarCfdi: null });
  } finally {
    mode.mockRestore();
  }
});

test('El inspector de solo lectura nunca hereda la vista del piloto y el motor local sigue operativo', () => {
  const mode = spyOn(review, 'checkReviewMode').mockReturnValue(true);
  const client = accountingClient();
  const scope = (isReadOnlyClient: boolean) => exercise(() => useAddCfdiScope({
    activeCompanyId: company.id, currentYear: company.currentYear, currentPeriod: company.currentPeriod,
    actor: 'consulta', isReadOnlyClient
  }), [], client)[0]!;
  try {
    client.setQueryData(['erp27-add', company.id, 'consulta'], true);
    expect(scope(true)).toMatchObject({ addPilot: false, isWriteBlocked: true });
    mode.mockReturnValue(false);
    expect(exercise(useAddCfdiManager, [], client)[0]).toMatchObject({ addPilot: true, isWriteBlocked: false });
  } finally {
    mode.mockRestore();
  }
});

test('Al cambiar de una compra de contado a una nota parcial sobre PPD se abona al gasto sin mover bancos', () => {
  const states = exercise(useAddCfdiManager, [
    s => s.openContabilizarModal(expense),
    s => s.setCounterAccountCode('102-01-001'),
    s => s.openContabilizarModal(note)
  ], accountingClient());
  expect(states[1]?.counterAccountCode).toBe('');
  expect(states[1]?.previewMovements).toEqual([]);
  const purchase = states[2]!;
  expect(purchase.counterAccountCode).toStartWith('102-');
  expect(purchase.previewMovements).toContainEqual(expect.objectContaining({
    code: purchase.counterAccountCode, abono: 1160
  }));
  const adjustment = states[3]!;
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
