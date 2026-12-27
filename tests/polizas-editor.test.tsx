import { createRef, Children, isValidElement, type ReactNode } from 'react';
import { expect, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { render } from './fiscal-bancos-render';
import { AsambleaTraspasoModal } from '../src/views/polizas/AsambleaTraspasoModal';
import { PedimentoEditorModal, useEditorPedimento } from '../src/views/polizas/PedimentoEditorModal';
import { exercise } from './fiscal-bancos-transiciones';
import { DialogoPoliza } from '../src/views/polizas/DialogoPoliza';
import { FormularioPedimento } from '../src/views/polizas/FormularioPedimento';
import { DialogoPlantillas } from '../src/views/polizas/DialogoPlantillas';
import { PolizaEditorModal, useEditorPoliza, type PolizaEditorModalProps } from '../src/views/polizas/PolizaEditorModal';
import { PolizaTemplatesModal, usePlantillasPoliza } from '../src/views/polizas/PolizaTemplatesModal';
import { PolizaImportModal } from '../src/views/polizas/PolizaImportModal';

import { conPantalla } from './piloto-dom';
import { invoice } from './conciliacion-contexto-datos';
import { createPolizaSnapshot } from '../src/views/polizas/polizaDirtyCheck';

test('Editar desde otro periodo conserva el folio y distingue importes, cuentas y fecha', () => {
  const props = editor(false, true);
  const draft = props.draftState;
  draft.editingFolio = 73;
  draft.editingPolizaPeriodo = 10;
  draft.initialSnapshot = createPolizaSnapshot(draft);
  draft.isDateDifferentPeriod = true;
  props.context.currentPeriod = 11;
  props.actions.onUseActivePeriodDate = () => { throw Error('No sustituir la fecha de una póliza guardada'); };
  const html = () => render(<PolizaEditorModal {...props}/>).replace(/<[^>]+>/g, '');
  expect(html()).toContain('Editar ingreso 73');
  expect(html()).toContain('Periodo activo P11/2026 · Asiento P10/2026');
  expect(html()).not.toContain('Usar fecha del periodo activo');
  draft.movements = draft.movements.map((m, i) => i ? m : {...m, accountId:sales.id});
  expect(html()).toContain(`→ ${sales.code} · ${sales.name}`);
  const markup = render(<PolizaEditorModal {...props}/>);
  const fields = markup.match(/<input[^>]+aria-label="(?:Cargo|Abono) partida 1"[^>]*>/g);
  const hints = fields?.map(input => input.match(/aria-describedby="([^"]+)"/)?.[1]);
  expect(hints).toHaveLength(2);
  for (const hint of hints ?? []) {
    expect(hint).toBeTruthy();
    expect(markup).toContain(`id="${hint}"`);
  }
  draft.movements = draft.movements.map((m, i) => i ? m : {...m,accountId:'sin-destino'});
  expect(html()).toContain('1 cuenta modificada · Importes sin cambios');
  expect(html()).toContain('→ Sin cuenta');
  draft.movements[0]!.cargo += 1;
  draft.fecha = '2026-10-11';
  expect(html()).toContain('Revisar importes · Fecha modificada');
  expect(html()).not.toContain('Importes sin cambios');
  draft.movements.pop();
  expect(html()).toContain('Cambió el número de partidas');
  props.context.isPendingSave = true;
  expect(html()).toContain('Actualizando partidas');
});

const noop = () => {};
const { common: { company }, bank, current, client } = reportData();
const accounts = current.trialBalance;
const affectableAccounts = accounts.filter(a=>a.isAffectable);
const sales = affectableAccounts.find(a=>a.code.startsWith('401'))!;
const common = { isOpen:true, onClose:noop, companyId:company.id, currentYear:2026, currentPeriod:10,
  accounts, affectableAccounts };
function editor(locked:boolean, balance:boolean): PolizaEditorModalProps {
  const amount = balance ? 899.02 : 850.01;
  return {
    dialogRef:createRef<HTMLDialogElement>(), isOpen:true,
    draftState:{
      editingPolizaId:balance ? 'edicion':null, tipo:'INGRESO', fecha:'2026-10-09',
      concepto:'Cobro de servicio', cfdiUuid:'', cfdiUuids:[], formError:null,
      movements:[
        {accountId:bank.id, concepto:'Banco', referencia:'P1', cargo:899.02, abono:0},
        {accountId:sales.id, concepto:'Venta', referencia:'P1', cargo:0, abono:amount},
      ],totalCargos:899.02,totalAbonos:amount,difference:balance?0:49.01,
      isBalanced:balance,isDateDifferentPeriod:false,
    },
    context:{activeCompany:company, currentYear:2026,currentPeriod:10,isPeriodLocked:locked,
      predictedNextFolio:7,pendingCfdis:[],accounts,affectableAccounts,isPendingSave:false},
    actions:{ onClose:noop,setTipo:noop,setFecha:noop,setConcepto:noop,handleSelectCfdiForForm:noop,
      handleAddCfdiUuid:noop,handleRemoveCfdiUuid:noop,setFormError:noop,setMovements:noop,
      applyQuickTemplate:noop,addIva16Line:noop,autoBalanceDifference:noop,applyBalanceToRow:noop,
      onSave:noop,onSaveAsTemplate:async()=>{} },
  };
}

for (const locked of [false,true]) {
  test('Captura, importación y plantillas con periodo cerrado ' + locked, () => {
    const views = {
      asamblea:<AsambleaTraspasoModal {...common} isPeriodLocked={locked} isReadOnlyClient={locked}/>,
      pedimento:<PedimentoEditorModal {...common} isPeriodLocked={locked} onSavePoliza={noop} isSaving={false}/>,
      balance:<PolizaEditorModal {...editor(locked,true)}/>,
      diferencia:<PolizaEditorModal {...editor(locked,false)}/>,
      carga:<PolizaImportModal {...common} isReadOnlyClient={locked}/>,
      plantillas:<PolizaTemplatesModal {...common} isWriteBlocked={locked} templates={[]} onApplyTemplate={noop}/>,
    };
    for (const [title, view] of Object.entries(views)) {
      const html = render(view,locked,client());
      const plain = html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
      const labels: Record<string, string[]> = {
        asamblea:['Traspaso de Resultados (Asamblea)','Generar Póliza de Traspaso'],
        pedimento:['Pedimento de Importación','Generar Póliza ($0.00)'],
        balance:['Editar Póliza','Abonos: $899.02','Dif: $0.00',locked?'Periodo Bloqueado':'Guardar Cambios'],
        diferencia:['Capturar Nueva Póliza','49.01','Cuadrar',locked?'Periodo Bloqueado':'Guardar y Aplicar'],
        carga:['Importador de Pólizas','CONTPAQi TXT'],
        plantillas:['Pre-pólizas y Pólizas Recurrentes','Cerrar'],
      };
      for (const label of labels[title]!) expect(plain).toContain(label);
      if (title==='balance' || title==='diferencia') expect(plain.includes('Guardar como plantilla')).toBe(!locked);
    }
  });
}

function submit(node:ReactNode) {
  let found = 0;
  function find(tree:ReactNode) {
    Children.forEach(tree,child=>{
      if (!isValidElement<{children?:ReactNode,onSubmit?:(event:{preventDefault:()=>void})=>void}>(child)) return;
      if (child.type === 'form' && child.props.onSubmit) {
        found++;
        child.props.onSubmit({preventDefault:noop});
      } else find(child.props.children);
    });
  }
  find(node);
  expect(found).toBe(1);
}

test('El formulario bloquea dobles envíos, diferencias y periodos cerrados', async () => {
  for (const [locked, balanced] of [[true,true],[false,false],[false,true]] as const) {
    const props = editor(locked,balanced);
    let calls = 0;
    props.actions.onSave = () => { calls++; };
    const [s] = exercise(()=>useEditorPoliza(props),[],client());
    if (!s) throw Error('Sin editor');
    const form = DialogoPoliza(s);
    submit(form);
    submit(form);
    await new Promise(resolve=>setTimeout(resolve,0));
    expect(calls).toBe(locked || !balanced ? 0 : 1);
  }
});

test('Pedimento y plantilla avisan del descarte antes de salir', () => {
  const [ped] = exercise(()=>useEditorPedimento({...common,isSaving:false,onSavePoliza:noop}),[],client());
  const [tpl] = exercise(()=>usePlantillasPoliza({
    ...common,isWriteBlocked:false,onApplyTemplate:noop,templates:[],
  }),[],client());
  if (!ped || !tpl) throw Error('Sin estado');
  expect(render(<FormularioPedimento {...ped} confirmDiscard/>)).toContain('¿Descartar pedimento?');
  expect(render(<DialogoPlantillas {...tpl} confirmDiscard/>)).toContain('¿Descartar cambios de la plantilla?');
});

test('El editor distingue clasificación y aprobación del cuadre sin duplicar el CFDI', async () => {
  const props = editor(false,true);
  const draft = props.draftState;
  draft.missingApproval=true;
  draft.cfdiUuids=[invoice.uuid];
  props.context.allCfdis=[invoice];
  props.context.accounts=props.context.accounts.map(a=>a.id===draft.movements[0]?.accountId?{...a,code:'999-99-999'}:a);
  const html = () => render(<PolizaEditorModal {...props}/>).replace(/<[^>]+>/g, '');
  const before=html();
  for (const copy of ['1 de 2 partidas por clasificar','Aprobación sin constancia','Ir a la primera pendiente',
    'Administrar CFDI (1)','Servicios Litoral','Sumas iguales']) expect(before).toContain(copy);
  await conPantalla(async p=>{
    await p.render(<PolizaEditorModal {...props}/>);
    const jump = Array.from(document.querySelectorAll('button')).find(el=>el.textContent==='Ir a la primera pendiente');
    expect(jump).toBeDefined();
    await p.click(jump!);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Cuenta contable partida 1');
  });
  draft.missingApproval=false;
  props.context.accounts=accounts;
  expect(html()).not.toContain('por clasificar');
  expect(html()).not.toContain('Aprobación sin constancia');
});
