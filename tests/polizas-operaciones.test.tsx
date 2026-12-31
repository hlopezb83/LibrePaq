import { expect, spyOn, test } from 'bun:test';
import { act } from 'react';
import * as notifications from '../src/context/ToastContext';
import { useNotificaciones } from '../src/context/useNotificaciones';
import { conPantalla } from './piloto-dom';
import { reportData } from './reportes-escenarios';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { controls } from './fiscal-bancos-elementos';
import { Input, Select } from '../src/components/ui';
import { buildPolizaImportPreview } from '../src/lib/services/poliza-import-parser';
import { PolizaImportModal, useImportacionPolizas } from '../src/views/polizas/PolizaImportModal';
import { DialogoImportacionPolizas } from '../src/views/polizas/DialogoImportacionPolizas';
import { useTraspasoAsamblea } from '../src/views/polizas/AsambleaTraspasoModal';
import { FormularioAsamblea } from '../src/views/polizas/FormularioAsamblea';
import { usePieEditor } from '../src/views/polizas/PolizaEditorFooter';
import { ControlesPieEditor } from '../src/views/polizas/ControlesPieEditor';
import { useEncabezadoEditor } from '../src/views/polizas/PolizaEditorHeader';
import { PlantillasRapidas } from '../src/views/polizas/PlantillasRapidas';
import { EncabezadoAsiento } from '../src/views/polizas/EncabezadoAsiento';

const noop = () => {};
const { common: { company }, bank, current, client } = reportData();
const accounts = current.trialBalance;
const affectableAccounts = accounts.filter(a=>a.isAffectable);
const sales = affectableAccounts.find(a=>a.code.startsWith('401'))!;
const common = { isOpen:true, onClose:noop, companyId:company.id, currentYear:2026, currentPeriod:10,
  accounts, affectableAccounts, isPeriodLocked:false, isReadOnlyClient:false };

test('El traspaso indica una consulta pendiente, error de historial o posible duplicación', () => {
  const [s] = exercise(()=>useTraspasoAsamblea(common),[],client());
  if (!s) throw Error('Sin asamblea');
  expect(render(<FormularioAsamblea {...s} isLoading/>)).toContain('Verificando pólizas');
  expect(render(<FormularioAsamblea {...s} isError error={Error('Error de consulta')}/>)).toContain('Reintentar');
  const history = [{polizaId:'asis',tipo:'DIARIO' as const,folio:33,periodo:2,touchedAccounts:['305-01-001'],fecha:'2026-02-01',concepto:'Reserva de prueba',amount:23}];
  const html = render(<FormularioAsamblea {...s}
    analysis={{...s.analysis,hasExistingManualPoliza:true, matchingPolizas:history}}/>);
  expect(html).toContain('Reserva de prueba');
  expect(html).toContain('Confirmo que requiero generar un traspaso adicional');
});

function polizaCsv(concepto: string, amount: string) {
  return [
    'fecha,tipo,concepto,cuenta,referencia,concepto_mov,cargo,abono,uuid',
    '2026-10-15,INGRESO,'+concepto+','+bank.code+',A,Cobro,'+amount+',0,',
    '2026-10-15,INGRESO,'+concepto+','+sales.code+',A,Ingreso,0,'+amount+',',
  ].join('\n');
}

test('Vista previa del importador con partida doble, archivo descuadrado y descarte', () => {
  const [s] = exercise(()=>useImportacionPolizas(common),[],client());
  if (!s) throw Error('Sin importación');
  const textContent = [
    polizaCsv('Cobro completo', '145.17'),
    '2026-10-16,INGRESO,Cobro parcial,'+bank.code+',B,Cobro,12,0,',
  ].join('\n');
  const preview = buildPolizaImportPreview({ fileName:'carga.csv',textContent,affectableAccounts,lockedPeriods:new Set() });
  expect(preview.polizas.map(p=>p.canImport)).toEqual([true,false]);
  const html = render(<DialogoImportacionPolizas {...s} preview={preview} isCheckingLocks={false}/>);
  expect(html).toContain('Cobro completo');
  expect(html).toContain('Cobro parcial');
  expect(html).toContain('$145.17');
  expect(html).toContain('Lista');
  const discard = render(<DialogoImportacionPolizas {...s} preview={preview} confirmDiscard/>);
  expect(discard).toContain('Seguir revisando');
});

test('El selector de pólizas conserva el concepto en UTF-8 y Windows-1252 y permite volver a elegir el CSV', async () => {
  const notice = spyOn(notifications, 'useToast').mockImplementation(useNotificaciones);
  try {
    await conPantalla(async p => {
      p.client.setQueryDefaults(['period-lock'], { staleTime: Infinity });
      p.client.setQueryData(['period-lock', company.id, 'by-year', 2026], []);
      await p.render(<PolizaImportModal {...common}/>);
      const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
      for (const [concepto, utf8] of [['Depósito', true], ['Póliza', false]] as const) {
        const csv = polizaCsv(concepto, '15.32');
        const bytes = utf8 ? new TextEncoder().encode(csv) : Uint8Array.from(csv, c => c.charCodeAt(0));
        const file = new File([bytes], 'polizas.csv');
        Object.defineProperty(input, 'value', { value: file.name, writable: true, configurable: true });
        Object.defineProperty(input, 'files', { value: [file], configurable: true });
        await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
        await p.esperar(() => document.body.textContent?.includes(concepto) === true);
        expect(document.body.textContent).toContain('Importar 1 Póliza(s) Válida(s)');
        expect(input.value).toBe('');
      }
    });
  } finally { notice.mockRestore(); }
});

test('Periodo bloqueado y fecha distinta conservan sus avisos en el encabezado', () => {
  const events:string[] = [];
  const [s] = exercise(()=>useEncabezadoEditor({
    editingPolizaId:null, tipo:'DIARIO', setTipo:t=>events.push(t), fecha:'2026-09-05', setFecha:noop,
    concepto:'Ajuste', setConcepto:noop, conceptoInputRef:{current:null}, onConceptoEnter:()=>events.push('salto'),
    cfdiUuids:[],pendingCfdis:[],handleSelectCfdiForForm:noop,handleAddCfdiUuid:noop,handleRemoveCfdiUuid:noop,
    formError:'Captura incompleta',isDateDifferentPeriod:true,onUseActivePeriodDate:noop,
    applyQuickTemplate:noop,isPeriodLocked:false,
  }),[]);
  if (!s) throw Error('Sin encabezado');
  const html = render(<EncabezadoAsiento {...s} isPeriodLocked/>);
  for (const label of ['Periodo Bloqueado','Usar fecha del periodo activo','Captura incompleta','P09/2026']) {
    expect(html).toContain(label);
  }
  const template = {id:'tpl',name:'Plantilla de nómina',companyId:company.id,tipo:'DIARIO' as const,
    conceptoDefault:'Nómina',movementsJson:[]};
  const state = {...s,polizaTemplates:[template],applySavedTemplate:(row:{id:string})=>events.push(row.id)};
  const selector = controls(PlantillasRapidas({estado:state}),Select)[0]!;
  const target = {value:'tpl'};
  Reflect.apply(selector.onChange!,null,[{target}]);
  expect(target.value).toBe('');
  const tree = EncabezadoAsiento(s);
  const fields = [...controls(tree,Select),...controls(tree,Input)];
  for(const field of fields) {
    if (field.onKeyDown) Reflect.apply(field.onKeyDown,null,[{ key:'Enter',preventDefault:noop }]);
    if (field.onChange) Reflect.apply(field.onChange,null,[{target:{value:'EGRESO'}}]);
  }
  expect(events).toEqual(['tpl','EGRESO','salto']);
});

test('La plantilla conserva el nombre y permite descartar el borrador', async () => {
  const names:string[] = [];
  const [s,editing] = exercise(()=>usePieEditor({
    editingPolizaId:null,isBalanced:true,totalCargos:10,totalAbonos:10,difference:0,isPendingSave:false,
    isPeriodLocked:false,submitButtonRef:{current:null},autoBalanceDifference:noop,onCancel:noop,
    onSaveAsTemplate:async name=>{names.push(name);},
  }),[v=>{v.setNamingTemplate(true);v.setTemplateName('Renta');}]);
  if (!s || !editing) throw Error('Sin pie');
  expect(render(<ControlesPieEditor {...s} isEmpty isBalanced={false}/>)).toContain('En Captura');
  expect(render(<ControlesPieEditor {...s} confirmDiscard/>)).toContain('Seguir editando');
  const tree = ControlesPieEditor(editing);
  const field = controls(tree, Input)[0]!;
  expect(field.value).toBe('Renta');
  await Reflect.apply(field.onKeyDown!,null,[{key:'Enter',preventDefault:noop,stopPropagation:noop}]);
  expect(names).toEqual(['Renta']);
});
