import { expect, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { controls } from './fiscal-bancos-elementos';
import { Input, Select } from '../src/components/ui';
import { AccountPickerCombobox } from '../src/components/account-picker/AccountPickerCombobox';
import { useRenglonMovimiento, type PolizaMovementRowProps } from '../src/views/polizas/PolizaMovementRow';
import { RenglonMovimiento } from '../src/views/polizas/RenglonMovimiento';
import { ReferenciaMovimiento } from '../src/views/polizas/ReferenciaMovimiento';
import { CeldasImportes } from '../src/views/polizas/CeldasImportes';
import { useImportesMovimiento } from '../src/views/polizas/PolizaMovementAmountCells';
import type { DraftMovement } from '../src/views/polizas/poliza-editor.types';

const { bank, current, common } = reportData();
const noop = () => {};
function row() {
  const dollar = { ...bank, currency:'USD' as const };
  const entries: DraftMovement[] = [
    {accountId:'a',referencia:'REF-7',concepto:'Octubre',cargo:0,abono:200},
    {accountId:bank.id,referencia:'',concepto:'',cargo:0,abono:0},
  ];
  const actions:string[] = [];
  const props: PolizaMovementRowProps = {
    idx:1, mov:entries[1]!, movementsCount:2, accounts:[dollar], affectableAccounts:[dollar],
    businessSegments:[{id:'aereo',code:'AIR',name:'Aéreo',companyId:common.company.id,isActive:true}],
    cfdiUuids:['18060EFF-35B6-47CC-95DE-000000000007'],
    concepto:'Octubre', difference:-200, accountRefs:{current:[]}, referenciaRefs:{current:[]},
    conceptoRefs:{current:[]},cargoRefs:{current:[]},abonoRefs:{current:[]},
    setMovements:update=>{
      const next = typeof update === 'function' ? update(entries) : update;
      entries.splice(0,entries.length,...next);
    },
    applyBalanceToRow:(_,side)=>actions.push(side),addIva16Line:idx=>actions.push('iva'+idx),
    onRowFocus:noop,onDeleteRow:noop,autoBalanceDifference:noop,onLastRowSubmitFocus:noop,
  };
  return {props,entries,actions};
}
const key = (value:string) => ({key:value,preventDefault:noop,stopPropagation:noop,
  currentTarget:{value:'',selectionStart:0,selectionEnd:0}});
function change(field:{onChange?:unknown}, value:string) {
  if (typeof field.onChange !== 'function') throw Error('Sin manejador');
  field.onChange({target:{value}});
}

test('F4, copia de referencia, segmento y CFDI modifican sólo la partida seleccionada', () => {
  const {props,entries,actions} = row();
  const [s] = exercise(()=>useRenglonMovimiento(props),[]);
  if (!s) throw Error('Sin fila');
  const tree = RenglonMovimiento(s);
  Reflect.apply(tree.props.onKeyDown,null,[key('F4')]);
  const locked = RenglonMovimiento({...s,isPeriodLocked:true});
  Reflect.apply(locked.props.onKeyDown,null,[key('F4')]);
  expect(actions).toEqual(['iva1']);
  const ref = controls(tree,Input)[0]!;
  change(ref,'Manual');
  expect(entries[1]!.referencia).toBe('Manual');
  for (const input of ['Enter','F3']) Reflect.apply(ref.onKeyDown!,null,[key(input)]);
  const concept = ReferenciaMovimiento({estado:s});
  const field = controls(concept,Input)[0]!;
  change(field,'Editado');
  for (const input of ['Enter','F3']) Reflect.apply(field.onKeyDown!,null,[key(input)]);
  const selects = controls(concept,Select);
  change(selects[0]!,props.cfdiUuids![0]!);
  change(selects[1]!,'aereo');
  const account = controls(tree,AccountPickerCombobox)[0]!;
  account.onChange(current.trialBalance[0]!.id);
  account.onAdvance?.();
  expect(entries[1]).toMatchObject({referencia:'REF-7',concepto:'Octubre',
    businessSegmentId:'aereo',cfdiUuid:props.cfdiUuids![0],accountId:current.trialBalance[0]!.id});
  expect(entries[0]!.businessSegmentId).toBeUndefined();
});

test('Las capturas en dólares mantienen seis decimales del tipo y redondean a centavos', () => {
  const {props,entries,actions} = row();
  const [s] = exercise(()=>useImportesMovimiento({...props,isLastRow:false}),[]);
  if (!s) throw Error('Sin celdas');
  const cells = controls(CeldasImportes(s),Input);
  const caption = (name:string) => cells.find(f=>f['aria-label']===name+' partida 2')!;
  change(caption('Tipo de cambio'),'19.876543');
  change(caption('Cargo USD'),'10.14');
  expect(entries[1]).toMatchObject({cargo:201.55, cargoMe:10.14,abono:0,tipoCambio:19.876543});
  change(caption('Abono USD'),'3.14');
  expect(entries[1]).toMatchObject({cargo:0, abono:62.41,abonoMe:3.14,cargoMe:null});
  const original = Object.getOwnPropertyDescriptor(globalThis,'requestAnimationFrame');
  let selected = 0;
  Object.defineProperty(globalThis,'requestAnimationFrame',{configurable:true,value:()=>0});
  try {
    for (const input of cells) {
      Reflect.apply(input.onFocus!,null,[{currentTarget:{value:'',select:()=>{selected++;}}}]);
    }
    expect(selected).toBe(5);
  } finally {
    if (original) Object.defineProperty(globalThis,'requestAnimationFrame',original);
    else Reflect.deleteProperty(globalThis,'requestAnimationFrame');
  }
  for (const field of cells) {
    for (const k of ['=','Enter','+']) Reflect.apply(field.onKeyDown!,null,[key(k)]);
    Reflect.apply(field.onBlur!,null,[]);
  }
  expect(actions).toEqual(['cargo','abono']);
  expect(entries[0]).toMatchObject({cargo:0,abono:200});
});
