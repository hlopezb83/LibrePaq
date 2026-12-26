import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { bankTargetSearch, currentDocument, parseBankTarget, validBankView } from '../src/lib/consulta-bancaria';
import { useBancosTabState } from '../src/views/fiscal-bancos/useBancosTabState';
import { exercise } from './fiscal-bancos-transiciones';
import { pendingBreakdown, possibleEntries, sourcePages, verifiedMonth, pendingClassification } from '../src/views/fiscal-bancos/evidenciaBancaria';
import { formulaBanco } from '../src/views/fiscal-bancos/formulaBanco';
import { ConciliacionArithmeticCard } from '../src/views/fiscal-bancos/ConciliacionArithmeticCard';
import { BankStatementTable } from '../src/views/fiscal-bancos/BankStatementTable';
import { data, entry, invoice, receipt, scope, source } from './conciliacion-contexto-datos';

test('El enlace usa la empresa y el mes del acuse y falla cerrado si cambian versión, cuenta o moneda', () => {
  const raw = bankTargetSearch(scope, receipt).consultaBanco;
  const t = parseBankTarget(raw, scope.company)!;
  expect(t.month).toBe(10);
  expect(raw).not.toContain(scope.actor);
  expect(parseBankTarget(raw, 'otra')).toBeNull();
  expect(parseBankTarget('v1:malformado', scope.company)).toBeNull();
  expect(parseBankTarget(bankTargetSearch({...scope, month:13}, receipt).consultaBanco, scope.company)).toBeNull();
  expect(currentDocument(t, [[receipt]])).toBe(receipt);
  const linked = parseBankTarget(bankTargetSearch(scope, receipt, receipt.bankId).consultaBanco, scope.company)!;
  expect(linked.originBank).toBe(receipt.bankId);
  expect(currentDocument(linked, [[receipt]])).toBe(receipt);
  expect(currentDocument(linked, [[{...receipt, bankId: crypto.randomUUID()}]])).toBeNull();
  expect(currentDocument(t, [[{ ...receipt, version: 4 }, receipt]])).toBeNull();
  expect(currentDocument(t, [[{ ...receipt, integrated: false }]])).toBeNull();
  expect(currentDocument(t, [[{ ...receipt, accountId: 'otro' }]])).toBeNull();
  expect(currentDocument(t, [[{ ...receipt, status: 'withdrawn' }]])).toBeNull();
  expect(validBankView(t, receipt, data)).toBe(true);
  expect(validBankView(t, { ...receipt, currency: 'USD' }, data)).toBe(false);
  expect(validBankView(t, receipt, { ...data, periodo: 9 })).toBe(false);
});

test('Al cambiar de periodo conserva la cuenta elegida y jamás sustituye una elección inválida por la primera', () => {
  const first = { ...data.account, id: 'other' };
  const params = { activeCompanyId: scope.company, currentYear: 2026, currentPeriod: 8,
    accounts: [first, data.account], isPeriodLocked: false, enabled: true };
  const snapshots = exercise(() => useBancosTabState(params), [
    s => { s.setSelectedBankId(data.account.id); params.currentPeriod = 9; },
    () => { params.accounts = []; },
    () => { params.currentPeriod = 10; params.accounts = [first, data.account]; },
    () => { params.accounts = [first]; },
    () => { params.activeCompanyId = 'other'; },
  ]);
  expect(snapshots.map(s => s.effectiveBankId)).toEqual(['other', scope.account, '', scope.account, '', '']);
});

test('Sólo ofrece el saldo de un único estado mensual verificado de la cuenta y moneda actuales', () => {
  expect(verifiedMonth(scope, data, [receipt, { ...receipt, version: 2, status: 'review' }])).toBe(receipt);
  for (const row of [{ ...receipt, status: 'review' as const }, { ...receipt, from: '2026-10-02' },
    { ...receipt, to: '2026-11-01' }, { ...receipt, currency: 'USD' as const }]) {
    expect(verifiedMonth(scope, data, [row])).toBeUndefined();
  }
  expect(verifiedMonth(scope, data, [{...receipt, status: 'withdrawn', version: 4}, receipt])).toBeUndefined();
  expect(verifiedMonth(scope, data, [receipt, {...receipt, id:'otro'}])).toBeUndefined();
  expect(verifiedMonth({...scope, account: 'otro'}, data, [receipt])).toBeUndefined();
  expect(pendingBreakdown(data)).toEqual({current: 3, previous: 2});
  const formula = formulaBanco(data);
  expect(formula.saldoConciliadoEstimado).toBe(910);
  expect(formula.cargosBancoNoRegistrados).toBe(262);
  expect(formula.depositosBancoNoRegistrados).toBe(1172);
  const html = renderToStaticMarkup(<ConciliacionArithmeticCard reconData={data} reconFormula={formula}
    bankStatementFinalBalance={0} bankBalanceDraft="" hasCapturedBankBalance={false} verified={receipt} isLocked />);
  expect(html).toContain('Usar saldo del PDF');
  expect(html).toContain('Por capturar');
});

test('Página del PDF sólo con una ocurrencia inequívoca y referencia completa', () => {
  const last = source[2]!;
  expect(sourcePages(data, source).get('line-1')).toBe(3);
  expect(sourcePages(data, [last, last]).size).toBe(0);
  expect(sourcePages({...data, statementLines:[...data.statementLines, data.statementLines[4]!]}, [last]).size).toBe(0);
  expect(sourcePages(data, [{...last, reference:'1234'}]).size).toBe(0);
});

test('Presenta todas las pólizas posibles sin asociar automáticamente el CFDI ni mezclar empresas', () => {
  const entries = possibleEntries(data, [entry], [invoice]);
  expect(entries.get('line-1')?.[0]).toMatchObject({name:'Servicios Litoral', folio:'F123', temporary:true});
  expect(pendingClassification(entry)).toBe(true);
  const second = {...entry, id:'otro', folio:10, cfdiUuid:null, movements:entry.movements.map(m=>({...m, cfdiUuid:null}))};
  expect(possibleEntries(data, [entry, second], [invoice, {...invoice, id:'otro', polizaId:'otro', uuid:'otro'}]).get('line-1')).toHaveLength(2);
  for (const doc of [{...invoice, companyId:'otra'}, {...invoice, moneda:'USD'}, {...invoice, uuid:'ajeno'},
    {...invoice, total:250.01}, {...invoice, fecha:'2026-10-01'}, {...invoice, statusSat:'CANCELADO' as const},
    {...invoice, direction:'EMITIDO' as const}, {...invoice, polizaId:null}]) {
    expect(possibleEntries(data, [entry], [doc]).size).toBe(0);
  }
  expect(possibleEntries(data, [entry, {...entry, id:'rev', reversedPolizaId:entry.id}], [invoice]).size).toBe(0);
  const carried = { ...data, statementLines: data.statementLines.map(l => ({...l, periodo: 9})) };
  expect(possibleEntries(carried, [entry], [invoice]).size).toBe(0);
  expect(data.statementLines[4]?.matchedMovementId).toBeNull();
  const view = renderToStaticMarkup(<BankStatementTable reconData={data} isPeriodLocked={false}
    isReadOnlyClient isCreatePolizaPending={false} isUnmatchPending={false} onUnmatchBankLine={()=>{}} />);
  expect(view).toContain('00001234');
  expect(view).not.toContain('Crear Póliza');
  expect(view).not.toContain('Desconciliar');
});
