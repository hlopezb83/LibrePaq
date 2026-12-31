import { validatePolizaTemplateDraft } from '../src/views/polizas/polizaTemplateHelpers';
import { conPantalla } from './piloto-dom';
import { PolizaTemplateRow } from '../src/views/polizas/PolizaTemplateRow';
import type { PolizaTemplateMovement } from '../src/shared/types';
import * as React from 'react';
import {MutationObserver} from '@tanstack/react-query';
import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import {useDraftPolizaMovements} from '../src/views/polizas/useDraftPolizaMovements';
import {usePlantillasPoliza} from '../src/views/polizas/PolizaTemplatesModal';
import {printPolizasFormalPdf} from '../src/views/polizas/polizaPrintDocument';
import {exportPolizasCsv} from '../src/views/polizas/exportPolizasCsv';
import {exercise} from './fiscal-bancos-transiciones';
import {noop} from './cfdi-escenarios';
import {reportData} from './reportes-escenarios';
import {download,replace} from './recorrido-archivos';

const {current,common,polizas,bank}=reportData();
const accounts=current.trialBalance;
const affectableAccounts=accounts.filter(a=>a.isAffectable);
const sales=affectableAccounts.find(a=>a.code.startsWith('401-'))!;
const companyId=common.company.id;
const template={id:'plantilla',companyId,name:'Cobro',conceptoDefault:'Venta',tipo:'INGRESO' as const,
  movementsJson:[{accountCode:bank.code,cargoPct:100,businessSegmentId:'norte'},
    {accountCode:sales.code,abonoPct:100,referencia:'Venta',businessSegmentId:'norte'}]};
const params={isOpen:true,onClose:noop,companyId,isWriteBlocked:false,templates:[template],
  affectableAccounts,onApplyTemplate:noop};

test('Las plantillas de gasto gravado, venta PPD e impuestos cuadran con las cuentas de su naturaleza',()=>{
  const setTipo=mock((_v:string)=>{});
  const ok=spyOn(toast,'success').mockReturnValue('ok');
  try{
    const [,expense,ppd,tax,blank]=exercise(()=>useDraftPolizaMovements(accounts,23,setTipo,noop),[
      s=>s.applyQuickTemplate('GASTO_16'),s=>s.applyQuickTemplate('VENTA_PPD'),
      s=>s.applyQuickTemplate('PAGO_IMPUESTOS'),s=>s.resetDraftMovements()
    ]);
    expect(setTipo.mock.calls.map(([value])=>value)).toEqual(['EGRESO','DIARIO','EGRESO']);
    for(const state of [expense!,ppd!,tax!]){
      expect(state.isBalanced).toBe(true);
      expect(state.movements.every(m=>m.referencia==='TPL-023'&&m.accountId!=='')).toBe(true);
      expect(new Set(state.movements.map(m=>m._rowId)).size).toBe(3);
    }
    expect(expense!.movements.map(m=>m.cargo)).toEqual([1000,160,0]);
    expect(ppd!.movements.map(m=>m.abono)).toEqual([0,5000,800]);
    expect(tax!.totalCargos).toBe(3500);
    expect(blank!.movements).toHaveLength(2);
    expect(blank!.isBalanced).toBe(false);
  }finally{ok.mockRestore();}
});

test('Aplicar pre-póliza prioriza importes fijos y no reemplaza con otra cuenta un código faltante',()=>{
  const warning=spyOn(toast,'warning').mockReturnValue('aviso');
  const success=spyOn(toast,'success').mockReturnValue('ok');
  try{
    const [,pct,fixed,missing]=exercise(()=>useDraftPolizaMovements(accounts,4,noop,noop),[
      s=>s.applySavedTemplate(template,340.07),
      s=>s.applySavedTemplate({...template,movementsJson:[
        {accountCode:bank.code,cargoFixed:17.63,cargoPct:10},{accountCode:sales.code,abonoFixed:17.63}
      ]},734.19),
      s=>s.applySavedTemplate({...template,movementsJson:[
        {accountCode:'faltante',cargoPct:100},{accountCode:sales.code,abonoPct:100}
      ]})
    ]);
    expect(pct!.totalCargos).toBe(340.07);
    expect(pct!.movements.map(m=>m.businessSegmentId)).toEqual(['norte','norte']);
    expect(fixed!.totalCargos).toBe(17.63);
    expect(fixed!.isBalanced).toBe(true);
    expect(missing!.movements[0]!.accountId).toBe('');
    expect(warning.mock.calls[0]?.[0]).toContain('faltantes');
    expect(success).toHaveBeenCalledTimes(2);
  }finally{warning.mockRestore();success.mockRestore();}
});

test('La pre-póliza informa el primer error sin perder saldos, porcentajes ni cuentas faltantes', () => {
  const debit = { accountCode:bank.code, cargoFixed:3.54 };
  const credit = { accountCode:sales.code, abonoFixed:3.54 };
  const validate = (rows: PolizaTemplateMovement[], name = 'Cobro') =>
    validatePolizaTemplateDraft({ name, rows, affectableAccounts });
  expect(validate([], ' ').error).toContain('nombre');
  expect(validate([debit]).error).toContain('al menos 2');
  const missing = validate([debit, { ...credit, accountCode:'sin-cuenta' }, { accountCode:'sin-cuenta' }]);
  expect(missing).toMatchObject({isValid:false, missingAccountCodes:['sin-cuenta','sin-cuenta'],
    sumCargoFixed:3.54, sumAbonoFixed:3.54, usesPct:false});
  expect(missing.error).toBe('Hay partidas con cuentas faltantes o no afectables: sin-cuenta.');
  expect(validate([{ ...debit, cargoFixed:-3 },credit]).error).toContain('negativos');
  expect(validate([{ ...debit, abonoFixed:1 },credit]).error).toContain('solo Cargo');
  expect(validate([debit,{ ...credit,abonoFixed:3.55 }]).error).toContain('partida doble');
  expect(validate([{ ...debit,cargoPct:10.00002 },{ ...credit,abonoPct:10.00001 }]))
    .toMatchObject({ isValid:true, error:null, usesPct:true, sumCargoPct:10, sumAbonoPct:10 });
});

test('En plantillas, editar cargo o abono solo mantiene un importe y conserva el segmento', () => conPantalla(async p => {
  let current: PolizaTemplateMovement;
  function Row({ mode }: { mode:'FIXED'|'PCT' }) {
    const [value, setRow] = React.useState<PolizaTemplateMovement>({ accountCode: sales.code, businessSegmentId: 'norte' });
    current = value;
    return <PolizaTemplateRow amountMode={mode} idx={1} rowsCount={2} validAffectable={[sales]}
      activeSegments={[]} row={value} onRemoveRow={noop} onChangeRow={(_, fn) => setRow(fn)}/>;
  }
  for (const mode of ['FIXED', 'PCT'] as const) {
    await p.render(<Row mode={mode}/>);
    for (const field of ['Cargo','Abono'] as const) {
      const label = field + (mode === 'PCT' ? ' %' : '') + ' plantilla partida 2';
      const input = p.root.querySelector<HTMLInputElement>('[aria-label="' + label + '"]')!;
      await React.act(async () => { input.focus(); });
      await p.cambiar(input, '$8.9.126');
      expect(input.value).toBe('8.91');
      await p.cambiar(input, '5.');
      expect(input.value).toBe('5.');
      await React.act(async () => { input.blur(); });
      expect(input.value).toBe('5.00');
      const amounts = { cargoFixed:0, abonoFixed:0, cargoPct:0, abonoPct:0 };
      const key = (field === 'Cargo' ? 'cargo' : 'abono') + (mode === 'PCT' ? 'Pct' : 'Fixed');
      expect(current!).toEqual({ accountCode:sales.code, businessSegmentId:'norte', ...amounts, [key]:5 });
    }
  }
}));

test('Cambiar de plantilla con una captura pendiente exige confirmar, y el cambio de modalidad limpia importes',()=>{
  const onClose=mock(noop);
  const [,dirty,pending,selected,fixed,again,confirm,reset]=exercise(()=>usePlantillasPoliza({...params,onClose}),[
    s=>s.setName('Otra'),s=>s.startEdit(template),s=>s.applyEditTemplate(s.pendingEditTemplate!),
    s=>s.switchMode('FIXED'),s=>s.switchMode('PCT'),s=>s.handleSafeClose(),s=>s.resetForm()
  ],undefined,deps=>deps[0]===true);
  expect(dirty!.editingId).toBeNull();
  expect(pending!.name).toBe('Otra');
  expect(pending!.pendingEditTemplate).toEqual(template);
  expect(selected!.editingId).toBe(template.id);
  expect(selected!.amountMode).toBe('PCT');
  expect(fixed!.rows.map(r=>[r.cargoPct,r.abonoPct])).toEqual([[0,0],[0,0]]);
  expect(again!.rows.map(r=>[r.cargoFixed,r.abonoFixed])).toEqual([[0,0],[0,0]]);
  expect(confirm!.confirmDiscard).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
  reset!.handleSafeClose();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Guardar y eliminar la plantilla solicita el ID de su empresa y conserva el diagnóstico de rechazo',async()=>{
  const create=mock<typeof localApiClient.createPolizaTemplate>().mockResolvedValue(template);
  const update=mock<typeof localApiClient.updatePolizaTemplate>().mockResolvedValue(template);
  const remove=mock<typeof localApiClient.deletePolizaTemplate>()
    .mockRejectedValueOnce(Error('Sin permiso')).mockResolvedValue({deleted:true});
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'createPolizaTemplate').mockImplementation(create),
    spyOn(api,'updatePolizaTemplate').mockImplementation(update),
    spyOn(api,'deletePolizaTemplate').mockImplementation(remove)
  ]);
  const effects=spyOn(React,'useEffect').mockImplementation((mount,deps)=>{
    if(deps?.[0] instanceof MutationObserver)mount();
  });
  const error=spyOn(toast,'error').mockReturnValue('error');
  const success=spyOn(toast,'success').mockReturnValue('ok');
  try{
    const [,existing]=exercise(()=>usePlantillasPoliza(params),[s=>s.startEdit(template)]);
    await existing!.saveMutation.mutateAsync();
    expect(update).toHaveBeenCalledWith(template.id,{companyId,name:template.name,tipo:template.tipo,
      conceptoDefault:template.conceptoDefault,movementsJson:template.movementsJson});
    await expect(existing!.deleteMutation.mutateAsync(template.id)).rejects.toThrow('Sin permiso');
    expect(error).toHaveBeenCalledTimes(1);
    expect(success).toHaveBeenCalledTimes(1);
    await existing!.deleteMutation.mutateAsync(template.id);
    expect(remove).toHaveBeenCalledWith(template.id,companyId);
    const [,draft]=exercise(()=>usePlantillasPoliza(params),[
      s=>{s.setName('Nueva');s.setRows(existing!.rows);}
    ]);
    await draft!.saveMutation.mutateAsync();
    expect(create.mock.calls[0]![0]).toMatchObject({name:'Nueva',companyId,movementsJson:template.movementsJson});
    expect(success).toHaveBeenCalledTimes(3);
  }finally{for(const spy of [...spies,effects,error,success])spy.mockRestore();}
});

const base=polizas.find(p=>p.totalCargos===1840.23)!;
const entry={...base,concepto:'Flete <Costa> & Ruta',cfdiUuids:[' guia-1 ','GUIA-1'],cfdiUuid:'GUIA-1',
  movements:base.movements.map((m,i)=>({...m,referencia:'=8+3',cfdiUuid:i?'GUIA-2':null}))};

test('El PDF de pólizas escapa etiquetas y muestra folios, partida doble, firmas y rechazo de ventana bloqueada',async()=>{
  const printed=Promise.withResolvers<void>();
  let html='';
  const win={document:{open:noop,close:noop,write:(v:string)=>{html=v;}},print:()=>printed.resolve(),focus:noop};
  const open=mock(()=>win);
  const restore=replace(globalThis,'window',{open});
  try{
    expect(printPolizasFormalPdf([],common.company)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(printPolizasFormalPdf([entry],common.company)).toBe(true);
    await printed.promise;
    for(const value of ['Flete &lt;Costa&gt; &amp; Ruta','GUIA-1','GUIA-2','1,840.23','PÓLIZA CUADRADA',
      'ELABORÓ','AUTORIZÓ',common.company.rfc])expect(html).toContain(value);
    expect(html).not.toContain('<Costa>');
    Reflect.set(window,'open',()=>null);
    expect(printPolizasFormalPdf([entry],common.company)).toBe(false);
  }finally{restore();}
});

test('El CSV de pólizas conserva el UUID por partida con respaldo de cabecera y protege referencias',async()=>{
  const x=await download(()=>exportPolizasCsv([entry],common.company.rfc,2026,10));
  expect(x.name).toBe('Polizas_'+common.company.rfc+'_2026_P10.csv');
  const rows=(await x.blob.text()).trim().split('\n');
  expect(rows).toHaveLength(3);
  expect(rows[1]).toContain('GUIA-1');
  expect(rows[2]).toContain('GUIA-2');
  expect(rows[1]).toContain("'=8+3");
});
