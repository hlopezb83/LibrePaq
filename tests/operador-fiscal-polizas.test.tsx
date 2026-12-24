import { expect, mock, test } from 'bun:test';
import { Children, isValidElement, type ReactNode } from 'react';
import { useEditorPedimento } from '../src/views/polizas/PedimentoEditorModal';
import { usePolizaEditorActions } from '../src/views/polizas/usePolizaEditorActions';
import type { DraftMovement } from '../src/views/polizas/PolizaEditorModal';
import { BajaActivoFormulario } from '../src/views/fiscal-bancos/BajaActivoFormulario';
import { useBajaActivo } from '../src/views/fiscal-bancos/ActivosFijosBajaModal';
import { DiotContenido } from '../src/views/fiscal-bancos/DiotContenido';
import { useDeclaracionDiot } from '../src/views/fiscal-bancos/DiotDeclaracionTab';
import { Button } from '../src/components/ui';
import { SAMPLE_ACCOUNT, SAMPLE_ASSET } from './fiscal-bancos-datos';
import { diot } from './fiscal-bancos-escenarios';
import { controls } from './fiscal-bancos-elementos';
import { screenState } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { reportData } from './reportes-escenarios';
import { conPantalla } from './piloto-dom';

const noop = () => {};
const bank = {...SAMPLE_ACCOUNT, code:'102-01-003', bankEligibility:'verified' as const, bankChoiceRequired:true};

test('La venta de un activo exige elegir un banco al generar la póliza y bloquea el doble envío', () => {
  const onConfirm = mock(noop);
  const state = screenState(() => useBajaActivo({defaultDate:'2026-10-31',asset:SAMPLE_ASSET,accounts:[bank],
    isSubmitting:false,onConfirm,onClose:noop}));
  function submit(code:string) {
    const view=BajaActivoFormulario({...state,precioVenta:'145.75',cuentaCobroCode:code,generatePoliza:true});
    const preventDefault=mock(noop);
    function visit(tree: ReactNode) {
      if(!isValidElement<{children?:ReactNode,id?:string,onSubmit?:(e:{preventDefault:typeof preventDefault})=>void}>(tree))return;
      if(tree.type==='form' && tree.props.id==='fa-baja-form') tree.props.onSubmit!({preventDefault});
      else Children.forEach(tree.props.children,visit);
    }
    visit(view);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  }
  submit('');
  expect(onConfirm).not.toHaveBeenCalled();
  submit(bank.code);
  submit(bank.code);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({assetId:SAMPLE_ASSET.id,precioVenta:145.75,cuentaCobroCode:bank.code}));
});

test('El archivo DIOT sólo puede copiarse cuando existe contenido del periodo', () => {
  const copyDiotText=mock(async()=>true);
  const state=screenState(()=>useDeclaracionDiot({diotData:diot,isLoadingDiot:false,onExportDiotCsv:noop,onDownloadDiotTxt:noop}));
  const button = (batchTxtContent:string) => controls(DiotContenido({...state,copyDiotText,
    diotData:{...diot,batchTxtContent}}), Button).find(b=>b.children==='Copiar Contenido .TXT');
  expect(button(' ')?.disabled).toBe(true);
  const ready=button(diot.batchTxtContent);
  expect(ready?.disabled).toBe(false);
  Reflect.apply(ready!.onClick!,null,[]);
  expect(copyDiotText).toHaveBeenCalledTimes(1);
});

test('Un pedimento completo exige un banco habilitado en pesos o un agente aduanal', () => {
  const onSavePoliza=mock(noop);
  const dollar={...bank,id:'usd',code:'102-01-004',currency:'USD' as const};
  const states=exercise(()=>useEditorPedimento({isOpen:true,currentYear:2026,currentPeriod:10,
    accounts:[bank,dollar],onClose:noop,isSaving:false,onSavePoliza}),[
    s=>{s.f.setAduana('14');s.f.setPatente('1250');s.f.setConsecutivo('6000123');s.f.setDtaRaw('125');},
    s=>{s.f.handleConfirm();s.f.setCuentaBancoId(dollar.id);},
    s=>{s.f.handleConfirm();s.f.setCuentaBancoId(bank.id);},
  ]);
  for(const state of states.slice(1,3)){
    expect(state.disabledTitle).toContain('Selecciona un banco habilitado en pesos');
    expect(state.isSubmitDisabled).toBe(true);
  }
  expect(onSavePoliza).not.toHaveBeenCalled();
  const ready=states[3]!;
  expect(ready.f.cuentaBancoCode).toBe(bank.code);
  expect(ready.isSubmitDisabled).toBe(false);
  ready.f.handleConfirm();
  expect(onSavePoliza).toHaveBeenCalledTimes(1);
});

test('Una copia mantiene importes y contrapartida, pero exige volver a elegir el banco', async () => {
  const {polizas,bank:original,current}=reportData();
  const source=polizas.find(p=>p.movements.some(m=>m.accountId===original.id))!;
  const accounts=current.trialBalance.map(a=>({...a,bankChoiceRequired:true}));
  const drafts: DraftMovement[][]=[];
  const concepts:string[]=[];
  await conPantalla(async () => {
    const actions=screenState(()=>usePolizaEditorActions({
      accounts,affectableAccounts:accounts.filter(a=>a.isAffectable),cfdis:[],defaultPeriodDate:'2026-10-31',
      periodScope:'CURRENT',isPeriodLocked:false,isReadOnlyClient:false,isWriteBlocked:false,isAuxiliar:false,
      periodLocksMap:{},tipo:'DIARIO',fecha:'2026-10-01',concepto:'',cfdiUuids:[],movements:[],
      isDraftDirtyRef:{current:false},setEditingPolizaId:noop,setEditingPolizaPeriodo:noop,setTipo:noop,setFecha:noop,
      setConcepto:v=>{if(typeof v==='string')concepts.push(v);},setCfdiUuids:noop,setPendingCfdiOverwriteUuid:noop,
      setFormError:noop,setMovements:v=>{if(Array.isArray(v))drafts.push(v);},
      setInitialSnapshot:noop,setEditorSessionId:noop,setIsEditorOpen:noop,applySavedTemplate:noop,
    }));
    actions.openDuplicatePolizaModal(source);
  });
  expect(concepts).toEqual([source.concepto+' (Copia)']);
  expect(drafts).toHaveLength(1);
  expect(drafts[0]!.map(m=>[m.accountId,m.cargo,m.abono])).toEqual(
    source.movements.map(m=>[m.accountId===original.id?'':m.accountId,m.cargo,m.abono]));
  expect(drafts[0]!.every(d=>!source.movements.some(m=>m.id===d._rowId))).toBe(true);
});
