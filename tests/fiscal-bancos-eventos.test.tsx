import { usePanelInventario } from '../src/views/fiscal-bancos/InventarioCostoTab';
import { InventarioCostoCaptura } from '../src/views/fiscal-bancos/InventarioCostoCaptura';
import { base } from './fiscal-bancos-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { test, expect } from 'bun:test';
import { data, entry, invoice } from './conciliacion-contexto-datos';
import { possibleEntries } from '../src/views/fiscal-bancos/evidenciaBancaria';
import { Children, isValidElement, type ReactNode } from 'react';
import { controls } from './fiscal-bancos-elementos';
import { screenState, render } from './fiscal-bancos-render';
import { SAMPLE_ACCOUNT, SAMPLE_RECON, SAMPLE_ASSET } from './fiscal-bancos-datos';
import { Checkbox, ModalShell } from '../src/components/ui';
import { usePolizaBancaria } from '../src/views/fiscal-bancos/BankLinePolizaModal';
import { PolizaBancariaFormulario } from '../src/views/fiscal-bancos/PolizaBancariaFormulario';
import { BankLinePolizaMultiLines } from '../src/views/fiscal-bancos/BankLinePolizaMultiLines';
import { useBajaActivo } from '../src/views/fiscal-bancos/ActivosFijosBajaModal';
import { BajaActivoFormulario } from '../src/views/fiscal-bancos/BajaActivoFormulario';
import { useRegistroMovimiento } from '../src/views/fiscal-bancos/AddBankStatementLineModal';
import { RegistroMovimientoFormulario } from '../src/views/fiscal-bancos/RegistroMovimientoFormulario';

const noop=()=>{};
const shared={isSubmitting:false,onClose:noop,accounts:[SAMPLE_ACCOUNT]};
function runHandler(tree: ReactNode,id:string,prop:string,event:unknown) {
  let count=0;
  function visit(node:ReactNode) {
    if(!isValidElement<{children?:ReactNode,id?:string}>(node))return;
    if(node.props.id===id){
      const handler=Reflect.get(node.props,prop);
      if(typeof handler!=='function')throw new Error('Falta '+prop);
      Reflect.apply(handler,undefined,[event]);
      count++;
    }else Children.forEach(node.props.children,visit);
  }
  visit(tree);
  expect(count).toBe(1);
}

test('Una baja modificada pide confirmación antes de perder el importe de venta',()=>{
  const calls:string[]=[];
  const state=screenState(()=>useBajaActivo({...shared,defaultDate:'2026-10-31',asset:SAMPLE_ASSET,
    onConfirm:noop,onClose:()=>calls.push('cerrado')}));
  for(const confirmDiscard of [false,true]){
    const view=BajaActivoFormulario({...state,precioVenta:'100.01',confirmDiscard,
      setConfirmDiscard:v=>calls.push(String(v))});
    const [modal]=controls(view,ModalShell);
    modal!.onClose();
    if(!confirmDiscard)expect(calls).toEqual(['true']);
  }
  expect(calls).toEqual(['true','false','cerrado']);
});

test('Inventario conserva cuatro decimales al escribir, redondea al salir y distingue compras vacías de cero', () => {
  type Panel = ReturnType<typeof usePanelInventario>;
  const input = (estado: Panel, id: string, value: string) =>
    runHandler(InventarioCostoCaptura({ estado }), 'inv-' + id, 'onChange', {target:{value}});
  const blur = (estado: Panel, id: string) =>
    runHandler(InventarioCostoCaptura({ estado }), 'inv-' + id, 'onBlur', {});
  const [,draft,ready,,empty,zero,excess] = exercise(() => usePanelInventario(base), [
    s => { input(s,'initial','$11.12999'); input(s,'purchases','9.50'); input(s,'final','3.22'); },
    s => { blur(s,'initial'); blur(s,'purchases'); blur(s,'final'); },
    s => input(s,'purchases',''),
    s => blur(s,'purchases'),
    s => input(s,'purchases','0'),
    s => input(s,'final','11.14')
  ]);
  expect(draft!.initialInput).toBe('11.1299');
  expect(ready!).toMatchObject({ initialInput:'11.13', purchasesInput:'9.50', finalInput:'3.22',
    liveCost:{costOfSales:17.41}, isDirty:true, hasOverride:true, exceedsAvailable:false });
  expect(empty!).toMatchObject({ purchasesInput:'', hasOverride:false });
  expect(zero!.hasOverride).toBe(true);
  expect(excess!.exceedsAvailable).toBe(true);
});

test('El importe capturado descarta signos y separadores adicionales y vacía el cero',()=>{
  const changes:(string|number)[]=[];
  const state=screenState(()=>useRegistroMovimiento({addBankModalRef:{current:null},isOpen:true,bFecha:'2026-10-31',
    setBFecha:noop,bRef:'B-1',setBRef:noop,bDesc:'Compra',setBDesc:noop,bTipo:'CARGO',setBTipo:noop,bMonto:0,
    setBMonto:v=>changes.push(v),onClose:noop,onAddBankLineSubmit:noop,isAddBankLinePending:false}));
  const view=(montoDraft:string)=>RegistroMovimientoFormulario({...state,montoDraft,setMontoDraft:v=>changes.push(String(v))});
  runHandler(view(''),'bank-line-amount','onChange',{target:{value:'$3.2.1'}});
  runHandler(view('3.21'),'bank-line-amount','onBlur',{});
  runHandler(view('0'),'bank-line-amount','onBlur',{});
  expect(changes).toEqual(['3.21',3.21,'3.21',3.21,'',0]);
});

test('La advertencia de póliza previa también bloquea Enter y se renueva si cambia el candidato', () => {
  const sent: string[] = [];
  const line = data.statementLines[4]!;
  const state = screenState(() => usePolizaBancaria({ ...shared, line, currentBankAccountId: data.account.id,
    onSubmit: id => sent.push(id) }));
  const entries = possibleEntries(data, [entry], [invoice]);
  const evidence = { entries, pages: new Map<string, number>() };
  let acknowledged = '';
  const view = (extra = {}) => PolizaBancariaFormulario({ ...state, accountWarning: '', counterCode: '601-01-003',
    evidence: { ...evidence, ...extra }, acknowledged, acknowledge: value => {
      if (typeof value === 'string') acknowledged = value;
    } });
  const submit = (tree: ReturnType<typeof view>) => runHandler(tree, 'bank-line-poliza-form', 'onSubmit', { preventDefault: noop });
  submit(view());
  submit(view({ failed: true, entries: new Map() }));
  submit(view({ checking: true, entries: new Map() }));
  expect(sent).toHaveLength(0);
  controls(view(), Checkbox).find(c => String(c.label).includes('Revisé las pólizas'))!.onChange?.(true);
  submit(view({ entries: possibleEntries(data, [entry], [{ ...invoice, folio: 'F999' }]) }));
  expect(sent).toHaveLength(0);
  submit(view());
  expect(sent).toEqual([line.id]);
});

test('La póliza dividida evita duplicar el IVA y bloquea un segundo envío',()=>{
  const sent:unknown[]=[];
  const state=screenState(()=>usePolizaBancaria({...shared,line:SAMPLE_RECON.statementLines[0]!,
    currentBankAccountId:SAMPLE_ACCOUNT.id,onSubmit:(...args)=>sent.push(args)}));
  const entries=[{id:'a',accountCode:'601-01-001',side:'CARGO' as const,amount:200,concepto:'Costo'},
    {id:'b',accountCode:'601-01-002',side:'CARGO' as const,amount:50,concepto:'Comisión'}];
  const updates:unknown[]=[];
  const tree=PolizaBancariaFormulario({...state,multiMode:true,multiRows:entries,isMultiBalanced:true,accountWarning:'',
    setMultiRows:rows=>updates.push(rows),setMultiMode:flag=>updates.push(flag)});
  expect(render(tree)).toContain('Dividir en múltiples contracuentas');
  controls(tree,Checkbox).find(p=>p.id==='bank-poliza-multi-toggle')!.onChange?.(true);
  controls(tree,BankLinePolizaMultiLines)[0]!.onChange(entries);
  expect(updates).toEqual([true,entries]);
  for(let i=0;i<2;i++)runHandler(tree,'bank-line-poliza-form','onSubmit',{preventDefault:noop});
  expect(sent).toEqual([['line-1',{counterAccountCode:'',desglosarIva:false,counterLines:entries.map(e=>({
    accountCode:e.accountCode,side:e.side,amount:e.amount,concepto:e.concepto,
  }))}]]);
});

test('Una nueva partida queda sin cuenta hasta que el operador elige una', () => {
  const rows: string[] = [];
  const tree = screenState(() => BankLinePolizaMultiLines({
    rows: [], affectable: [SAMPLE_ACCOUNT], bankAmount: 200, isWithdrawal: true,
    onChange: entries => rows.push(entries[0]!.accountCode)
  }));
  function clickAdd(node: ReactNode) {
    if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return;
    if (node.props.children === 'Agregar partida') node.props.onClick?.();
    else Children.forEach(node.props.children, clickAdd);
  }
  clickAdd(tree);
  expect(rows).toEqual(['']);
});

test('Una plantilla incompleta tampoco se envía con Enter', () => {
  const sent: unknown[] = [];
  const state = screenState(() => usePolizaBancaria({ ...shared, line: SAMPLE_RECON.statementLines[0]!,
    currentBankAccountId: SAMPLE_ACCOUNT.id, onSubmit: (...args) => sent.push(args) }));
  const tree = PolizaBancariaFormulario({ ...state, multiMode: true, isMultiBalanced: true });
  expect(render(tree)).toContain('contracuenta compatible');
  runHandler(tree, 'bank-line-poliza-form', 'onSubmit', { preventDefault: noop });
  expect(sent).toEqual([]);
});
