import { strToU8,zipSync } from 'fflate';
import { validatePolizaImportPeriodo } from '../src/lib/services/poliza-import-contratos';
import { parseXlsxToRows } from '../src/lib/services/poliza-import-formats';
import { excelSerialToIsoDate } from '../src/lib/services/poliza-import-formats';
import { expect, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { useDraftPolizaMovements } from '../src/views/polizas/useDraftPolizaMovements';
import { usePolizasMutations } from '../src/views/polizas/usePolizasMutations';

const { common:{company}, current, client, polizas, bank } = reportData();
const accounts = current.trialBalance;
const expense = accounts.find(a=>a.isAffectable && a.code.startsWith('601'))!;
const noop = () => {};
const base = { accountId:expense.id,referencia:'01',concepto:'Flete',cargo:100.04,abono:0 };
const other = { ...base, accountId:bank.id,cargo:0 };
const draft = () => useDraftPolizaMovements(accounts,9,noop,noop);

test('El cuadre de cargo y abono conserva centavos en ambas direcciones', () => {
  const [, , a, , b, , c] = exercise(draft,[
    s=>s.setMovements([base,other]),s=>s.autoBalanceDifference(),
    s=>s.setMovements([base,{...other,abono:23.33}]),s=>s.applyBalanceToRow(1,'abono'),
    s=>s.setMovements([base,{...other,abono:201.33}]),s=>s.applyBalanceToRow(0,'cargo'),
  ],client());
  for (const state of [a,b,c]) {
    expect(state?.isBalanced).toBe(true);
    expect(state?.difference).toBe(0);
    expect(state?.totalAbonos).toBe(state?.totalCargos);
  }
  expect(a?.totalCargos).toBe(100.04);
  expect(b?.totalCargos).toBe(100.04);
  expect(c?.totalCargos).toBe(201.33);
});

test('El IVA de una partida y el segundo intento de F4 no duplican el impuesto', () => {
  const [, , tax, again] = exercise(draft,[
    s=>s.setMovements([base,other]),s=>s.addIva16Line(0),s=>s.addIva16Line(0),
  ],client());
  expect(tax?.movements.some(m=>m.cargo===16.01)).toBe(true);
  expect(again?.movements).toEqual(tax!.movements);
});

for (const locked of [true,false]) {
  test('Las mutaciones de pólizas rechazan el periodo cerrado o el acceso de consulta ' + locked, async () => {
    const [s] = exercise(()=>usePolizasMutations({
      activeCompanyId:company.id, currentYear:2026,currentPeriod:10, isPeriodLocked:locked,
      isReadOnlyClient:!locked, isPeriod13Locked:locked, editingPolizaId:null,
      tipo:'DIARIO',fecha:'2026-10-07',concepto:'Flete',cfdiUuid:'',polizas,
      movements:[base,{...other,abono:100.04}],accounts,setFormError:noop,setConfirmDeleteId:noop,
    }), [], client());
    if (!s) throw Error('Sin operaciones');
    const condition = locked ? /bloqueado|cerrado/i : /lectura/i;
    await expect(s.savePolizaMutation.mutateAsync()).rejects.toThrow(condition);
    await expect(s.closeYearMutation.mutateAsync()).rejects.toThrow(condition);
    await expect(s.deletePolizaMutation.mutateAsync(polizas[0]!.id)).rejects.toThrow(condition);
    await expect(s.createPedimentoMutation.mutateAsync({
      tipo:'DIARIO', fecha:'2026-10-01', concepto:'Aduana', movements:[],
    })).rejects.toThrow(condition);
    await expect(s.reversePolizaMutation.mutateAsync(polizas[0]!)).rejects.toThrow(condition);
    if (!locked) await expect(s.savePolizaTemplateMutation.mutateAsync('Plantilla')).rejects.toThrow(condition);
  });
}

test('La fecha serial de Excel se mantiene al inicio y al final del año', () => {
  expect(excelSerialToIsoDate(46023)).toBe('2026-01-01');
  expect(excelSerialToIsoDate(46387.75)).toBe('2026-12-31');
});

test('El importador detecta periodos incompatibles y la excepción del cierre de diciembre', () => {
  const group = { key:'1', tipo:'DIARIO' as const, fecha:'2026-10-02', concepto:'Compra', warnings:[], rows:[] };
  expect(validatePolizaImportPeriodo({...group,periodo:13},true)[0]).toContain('diciembre');
  expect(validatePolizaImportPeriodo({...group,periodo:8},true)[0]).toContain('no coincide');
  expect(validatePolizaImportPeriodo({...group,periodoInvalido:'90'},true)[0]).toContain('inválido');
  expect(validatePolizaImportPeriodo({...group,periodo:13,fecha:'2026-12-25'},true)).toEqual([]);
});

test('Excel conserva huecos y textos compartidos, enriquecidos y en línea', () => {
  const cells = '<c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c>'
    + '<c r="D1" t="inlineStr"><is><t>Subtotal</t></is></c><c r="E1"><v>123.45</v></c>';
  const archive = zipSync({
    'xl/sharedStrings.xml':strToU8('<sst><si><t>Cuenta</t></si><si><r><t>Gas</t></r><r><t>tos</t></r></si></sst>'),
    'xl/worksheets/sheet2.xml':strToU8('<worksheet><sheetData><row>'+cells+'</row></sheetData></worksheet>'),
  });
  expect(parseXlsxToRows(new Uint8Array(archive).buffer)).toEqual([['Cuenta','','Gastos','Subtotal','123.45']]);
});

test('Cuadre automático agrega una contrapartida y permite elegir la cuenta cuando no hay catálogo', () => {
  for (const list of [accounts, []]) {
    const [, , credit, , debit] = exercise(()=>useDraftPolizaMovements(list,10,noop,noop), [
      s=>s.setMovements([base]), s=>s.autoBalanceDifference(),
      s=>s.setMovements([{...other,abono:315.99}]), s=>s.autoBalanceDifference(),
    ],client());
    expect(credit?.movements[1]?.abono).toBe(100.04);
    expect(debit?.movements[1]?.cargo).toBe(315.99);
    expect(credit?.isBalanced).toBe(true);
    if (!list.length) expect(credit?.movements[1]?.accountId).toBe('');
  }
});

test('El cuadre respeta el signo y el tipo de cambio aunque se pida el lado opuesto', () => {
  const usd = [{...bank,currency:'USD' as const}, expense];
  const empty = {...other, tipoCambio:20};
  const [, ,credit, ,debit, ,iva] = exercise(()=>useDraftPolizaMovements(usd,12,noop,noop), [
    s=>s.setMovements([base, empty]),s=>s.applyBalanceToRow(1,'cargo'),
    s=>s.setMovements([{...base,cargo:0,abono:200.61}, empty]),s=>s.applyBalanceToRow(1,'abono'),
    s=>s.setMovements([base,{...other,concepto:''}]),s=>s.addIva16Line(0),
  ],client());
  expect(credit?.movements[1]).toMatchObject({abono:100.04,abonoMe:5,cargoMe:0});
  expect(debit?.movements[1]).toMatchObject({cargo:200.61,cargoMe:10.03,abonoMe:0});
  expect(iva?.movements).toHaveLength(2);
  expect(iva?.movements[1]?.cargo).toBe(16.01);
});
test('El cuadre global y el cuadre por partida dan el mismo importe en dólares', () => {
  const usd = [{...bank,currency:'USD' as const},expense];
  const empty = {...other,tipoCambio:20};
  const [, ,auto, ,direct] = exercise(()=>useDraftPolizaMovements(usd,12,noop,noop),[
    s=>s.setMovements([base,empty]),s=>s.autoBalanceDifference(),
    s=>s.setMovements([base,empty]),s=>s.applyBalanceToRow(1,'abono'),
  ],client());
  expect(direct?.movements[1]).toMatchObject({cargo:0,abono:100.04,abonoMe:5,cargoMe:0});
  expect(auto?.movements[1]).toEqual(direct!.movements[1]!);
});
