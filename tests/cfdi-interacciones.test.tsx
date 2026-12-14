import { test, expect } from 'bun:test';
import { isValidElement, Children, type ReactNode } from 'react';
import { render, screenState } from './fiscal-bancos-render';
import { controls } from './fiscal-bancos-elementos';
import { noop,doc,selectedCfdiIds,common,modal,accounts,previewMovements,table,makeCfdi } from './cfdi-escenarios';
import { useTablaCfdi, CfdiTable } from '../src/views/cfdi/CfdiTable';
import { TablaCfdiContenido } from '../src/views/cfdi/TablaCfdiContenido';
import { useCargaCfdi } from '../src/views/cfdi/CfdiDropzoneBar';
import { CargaCfdiAcciones } from '../src/views/cfdi/CargaCfdiAcciones';
import { CargaCfdiContenido } from '../src/views/cfdi/CargaCfdiContenido';
import { useAccionesLote } from '../src/views/cfdi/CfdiBatchActionBar';
import { AccionesLoteCfdi } from '../src/views/cfdi/AccionesLoteCfdi';
import { CfdiBatchPreviewModal } from '../src/views/cfdi/CfdiBatchPreviewModal';
import { useContabilizarCfdi } from '../src/views/cfdi/CfdiContabilizarModal';
import { ContabilizarCfdiContenido } from '../src/views/cfdi/ContabilizarCfdiContenido';
import { CuentasCfdi } from '../src/views/cfdi/CuentasCfdi';
import { AccountPickerCombobox } from '../src/components/account-picker/AccountPickerCombobox';
import { InlineConfirm } from '../src/components/ui';

function invoke(view:ReactNode,handler:string,evt:object):unknown {
  const handlers:Array<()=>unknown>=[];
  function check(v:ReactNode){
    if(!isValidElement<{children?:ReactNode}>(v))return;
    const fn=Reflect.get(v.props,handler);
    if(typeof fn==='function')handlers.push(()=>Reflect.apply(fn,undefined,[evt]));
    else Children.forEach(v.props.children,check);
  }
  check(view);
  expect(handlers).toHaveLength(1);
  return handlers[0]!();
}

test('La tabla separa los CFDI pendientes de los ocultos por filtros y los que siguen cargando',()=>{
  const props={...table,isPeriodLocked:false,filteredCfdis:[],totalPeriodCfdisCount:5,onResetFilters:noop};
  expect(render(<CfdiTable {...props} tab="PENDING"/>)).toContain('¡Al corriente!');
  const filtered=render(<CfdiTable {...props} tab="PENDING" hasSecondaryFilters/>);
  expect(filtered).toContain('Ningún comprobante coincide');
  expect(filtered).toContain('Limpiar filtros');
  expect(render(<CfdiTable {...props} isLoading/>)).toContain('Cargando comprobantes');
});

test('Las filas visibles exponen selección, retenciones, descuento, fecha de pago y paridad original',()=>{
  const docs=[doc,makeCfdi({id:'ret',folio:'102',isrRetenido:10,ivaRetenido:6,descuento:5,moneda:'USD',
    tipoCambio:17.25,isForeignNoCfdi:true}),makeCfdi({id:'rep',tipoComprobante:'P',folio:'103',fechaPago:'2025-10-25',
    statusSat:'CANCELADO',moneda:'EUR',tipoCambioInvalido:true})];
  const model=screenState(()=>useTablaCfdi({...table,isPeriodLocked:false,filteredCfdis:docs}));
  const virtualRows=docs.map((_,index)=>({index,key:index,size:50,start:index*50,end:index*50+50,lane:0}));
  const html=render(<TablaCfdiContenido {...model} virtualRows={virtualRows}/>);
  for(const label of ['Seleccionar CFDI A-100','USD · TC 17.25','Sin CFDI','TC inválido','Cancelado SAT','ISR:','IVA:']){
    expect(html).toContain(label);
  }
  expect(html).toContain('aria-selected="true"');
});

test('Escape respeta la operación en curso, cancela una confirmación y finalmente limpia la selección',()=>{
  const actions:string[]=[];
  const model=screenState(()=>useAccionesLote({isPeriodLocked:false,selectedCfdiIds,isBatchContabilizarPending:false,
    isBatchDeletePending:false,onBatchContabilizarSelected:noop,onBatchDeleteSelected:noop,onClearSelection:()=>actions.push('limpiar')}));
  for(const [pending,confirm] of [[true,true],[false,true],[false,false]] as const){
    const tree=AccionesLoteCfdi({...model,isAnyBatchPending:pending,confirmDelete:confirm,
      setConfirmDelete:v=>actions.push('confirmar '+v)});
    invoke(tree,'onKeyDown',{key:'Escape',preventDefault:noop,stopPropagation:noop});
  }
  expect(actions).toEqual(['confirmar false','limpiar']);
});

test('Arrastrar y soltar sólo importa si el periodo está abierto y el lote requiere confirmación',()=>{
  const events:string[]=[];
  const state=screenState(()=>useCargaCfdi({...common,isPeriodLocked:false,isDragging:false,
    setIsDragging:v=>events.push('sobre '+v),handleDrop:()=>events.push('aceptado'),fileInputRef:{current:null},
    handleFileUpload:noop,pendingCfdisCount:1,isBatchContabilizarPending:false,onBatchContabilizarPending:()=>events.push('lote'),
    showSoapFielPanel:false,setShowSoapFielPanel:noop,onExportCsv:noop,onOpenSimulator:noop,onSoapDownloadSuccess:noop,
    tab:'ALL',setTab:noop,totalCfdisCount:1,emitidosCount:0,recibidosCount:1}));
  const open=CargaCfdiContenido(state);
  invoke(open,'onDragOver',{preventDefault:noop});
  invoke(open,'onDragLeave',{currentTarget:{contains:()=>false}});
  invoke(open,'onDrop',{preventDefault:noop});
  invoke(CargaCfdiContenido({...state,isWriteBlocked:true}),'onDrop',{preventDefault:noop});
  expect(events).toEqual(['sobre true','sobre false','aceptado','sobre false']);
  const ask=CargaCfdiAcciones({estado:{...state,confirmBatchPoliza:true}});
  controls(ask,InlineConfirm)[0]!.onConfirm();
  expect(events.at(-1)).toBe('lote');
});

test('La previsualización de lote excluye cancelados y señala presuntos y definitivos',()=>{
  const html=render(<CfdiBatchPreviewModal {...modal} isPeriodLocked={false} companyId={doc.companyId}
    selectedCfdis={[makeCfdi({statusSat:'CANCELADO'}),makeCfdi({id:'p',validacionEfos:'PRESUNTO'}),
      makeCfdi({id:'d',validacionEfos:'DEFINITIVO'})]} groupingMode="PER_CFDI" businessSegmentId="" businessSegments={[]}/>);
  expect(html).toContain('cancelado(s) SAT');
  expect(html).toContain('1 EFOS DEFINITIVO');
  expect(html).toContain('1 EFOS PRESUNTO');
});

test('Se bloquean los selectores al cerrar, el REP conserva su deducibilidad y el segmento llega una sola vez',async()=>{
  const choices:string[]=[],submitted:unknown[]=[];
  const segment={id:'s1',companyId:doc.companyId,code:'MAR',name:'Marítimo',isActive:true};
  const model=screenState(()=>useContabilizarCfdi({...modal,...accounts,selectedCfdi:doc,
    setOperationAccountCode:v=>choices.push(v),setCounterAccountCode:v=>choices.push(v),
    previewMovements,allCfdis:[doc],businessSegments:[segment],onConfirm:opts=>submitted.push(opts)}));
  for(const locked of [true,false]){
    const elements=controls(CuentasCfdi({estado:{...model,isWriteBlocked:locked,counterAccounts:accounts.affectableAccounts}}),AccountPickerCombobox);
    expect(elements).toHaveLength(2);
    for(const element of elements)element.onChange(accounts.affectableAccounts[0]!.id);
  }
  expect(choices).toEqual([accounts.affectableAccounts[0]!.code,accounts.affectableAccounts[0]!.code]);
  const form=ContabilizarCfdiContenido({...model,selectedCfdi:makeCfdi({tipoComprobante:'P'}),
    businessSegmentId:segment.id,activeSegments:[segment],hasExplicitDeductibleEdit:false,
    isBalanced:true,isEfosBlocked:false,saveLearnedRuleIfEnabled:async()=>{}});
  const html=render(form);
  expect(html).toContain('Marítimo');
  expect(html).toContain('Complemento de Pago');
  for(let i=0;i<2;i++)await invoke(form,'onSubmit',{preventDefault:noop});
  expect(submitted).toEqual([{businessSegmentId:segment.id}]);
  const warning=render(<ContabilizarCfdiContenido {...model} needsCancelConfirm isCancelEnProceso
    selectedCfdi={makeCfdi({estatusCancelacion:'En proceso'})} overApplied={{...model.overApplied,exceeds:true,ncTotalMxn:200,saldoRefMxn:100}}/>);
  expect(warning).toContain('Advertencia de Cancelación SAT');
  expect(warning).toContain('Nota de Crédito excede saldo relacionado');
});
