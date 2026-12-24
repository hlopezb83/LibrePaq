import { expect, mock, spyOn, test } from 'bun:test';
import { accountingRulesApi } from '../src/lib/api/accounting-rules.api';
import { supabaseAccountingRules } from '../src/lib/supabase/supabase-accounting-rules';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import { buildAddPosting } from '../src/shared/engine/add-posting';
import { useCfdiContabilizarRules } from '../src/views/cfdi/useCfdiContabilizarRules';
import { usePolizaEditorActions } from '../src/views/polizas/usePolizaEditorActions';
import { fiscalClient } from './fiscal-bancos-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { bank, baseAccounts, custom, doc, expense, invoice, mxn, primary, registry } from './padron-bancos-add-datos';

const rule = { id: 'r', companyId: doc.companyId, name: 'Prueba', matchRfc: doc.emisorRfc, matchClaveProdServ: null,
  matchUsoCfdi: null, direction: doc.direction, operationAccountCode: expense.code, counterAccountCode: custom.code,
  deductiblePct: 100, priority: 1, autoLearned: true, createdAt: doc.fecha, updatedAt: doc.fecha };
const noop = () => {};

test('Una regla con auxiliar personalizado no mueve bancos, incluso si el importe difiere un centavo', () => {
  expect(() => buildAutoPolizaPlan(doc, registry, { rules: [rule] })).toThrow(/Verifica el banco/);
  expect(() => buildAddPosting(doc, registry, { rules: [rule] })).toThrow(/banco habilitado/);
  const another = bank('601-BANCO-ESPECIAL');
  const sale = { ...doc, direction: 'EMITIDO' as const, total: 1160.01 };
  const plan = buildAddPosting(sale, [...registry, another], { counterAccountCode: another.code });
  expect(plan.movements.find(m => m.accountId === another.id)?.cargo).toBe(1160.01);
  expect(plan.isBalanced).toBeTrue();
});

test('El despacho puede aprender la cuenta operativa sin fijar un banco en la regla', async () => {
  const client = fiscalClient();
  client.setQueryData(['accounting-rules', doc.companyId], [rule]);
  const applied = mock(noop);
  const counter = mock(noop);
  const [, , edited] = exercise(() => useCfdiContabilizarRules({
    selectedCfdi: doc, affectableAccounts: registry.filter(a => a.isAffectable),
    operationAccountCode: expense.code, counterAccountCode: mxn.code, setOperationAccountCode: noop,
    setCounterAccountCode: counter, fallbackPreviewMovements: [], onRuleApplied: applied
  }), [noop, state => state.setRememberRule(true)], client, deps => deps[0] === doc || deps[0] === doc.id);
  expect(applied).toHaveBeenCalledWith({ operationAccountCode: expense.code });
  expect(counter).not.toHaveBeenCalled();
  expect(edited?.effectivePreviewMovements.some(m => m.code === mxn.code)).toBeTrue();
  expect(edited?.effectivePreviewMovements.some(m => m.code === custom.code)).toBeFalse();
  const save = mock<typeof accountingRulesApi.upsertAccountingRule>().mockResolvedValue(rule);
  const spies = [accountingRulesApi, supabaseAccountingRules].map(api =>
    spyOn(api, 'upsertAccountingRule').mockImplementation(save));
  try {
    await edited!.saveLearnedRuleIfEnabled();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({ operationAccountCode: expense.code, counterAccountCode: null });
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

test('El editor no liga un UUID a renglones previos tras rechazar el banco. PPD sí propone cartera', () => {
  const setFormError = mock(noop);
  const setMovements = mock(noop);
  const attached: string[] = [];
  const props: Parameters<typeof usePolizaEditorActions>[0] = {
    accounts: registry, affectableAccounts: registry.filter(a => a.isAffectable), cfdis: [doc],
    defaultPeriodDate: '2026-10-01', periodScope: 'CURRENT', isPeriodLocked: false, isReadOnlyClient: false,
    isWriteBlocked: false, isAuxiliar: false, periodLocksMap: {}, tipo: 'DIARIO', fecha: '2026-10-15', concepto: '',
    cfdiUuids: [], movements: [], isDraftDirtyRef: { current: false }, setEditingPolizaId: noop, setEditingPolizaPeriodo: noop,
    setTipo: noop, setFecha: noop, setConcepto: noop, setPendingCfdiOverwriteUuid: noop,
    setCfdiUuids: value => attached.push(...(typeof value === 'function' ? value([]) : value)),
    setFormError, setMovements, setInitialSnapshot: noop, setEditorSessionId: noop, setIsEditorOpen: noop, applySavedTemplate: noop
  };
  const [editor] = exercise(() => usePolizaEditorActions(props), []);
  editor!.handleSelectCfdiForForm(doc.uuid);
  expect(attached).toEqual([]);
  expect(setMovements).not.toHaveBeenCalled();
  expect(setFormError).toHaveBeenCalledWith(expect.stringContaining('Bóveda'));
  const [credit] = exercise(() => usePolizaEditorActions({ ...props, cfdis: [invoice] }), []);
  credit!.handleSelectCfdiForForm(invoice.uuid);
  expect(attached).toEqual([invoice.uuid]);
  expect(setMovements).toHaveBeenCalledTimes(1);
  const [legacy] = exercise(() => usePolizaEditorActions({ ...props, accounts: baseAccounts }), []);
  legacy!.handleSelectCfdiForForm(doc.uuid);
  expect(setMovements).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ accountId: primary.id })]));
});
