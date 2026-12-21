import { test, expect } from 'bun:test';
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
