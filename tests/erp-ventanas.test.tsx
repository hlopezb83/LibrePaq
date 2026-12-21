import * as printDocument from '../src/views/polizas/polizaPrintDocument';
import { computePayrollExtendedAmarre } from '../src/shared/engine/payroll-summary.engine';
import { NominaReceiptsTable } from '../src/views/fiscal-bancos/NominaReceiptsTable';
import { Button } from '../src/components/ui';
import * as csvDocument from '../src/views/polizas/exportPolizasCsv';
import { PolizasFilterBar } from '../src/views/polizas/PolizasFilterBar';
import { PolizasView } from '../src/views/PolizasView';
import { usePolizasManager } from '../src/views/polizas/usePolizasManager';
import { controls } from './fiscal-bancos-elementos';
import { test, expect, spyOn } from 'bun:test';
import { unzipSync, strFromU8 } from 'fflate';
import { render, screenState } from './fiscal-bancos-render';
import { company, fiscalClient } from './fiscal-bancos-escenarios';
import { makeCfdi } from './cfdi-escenarios';
import { defaultVaultQuery } from '../src/shared/vault-query';
import { useVistaBoveda } from '../src/views/AddCfdiView';
import { DialogosDeComprobantes } from '../src/views/DialogosDeComprobantes';
import { useCfdiUploadAndExport } from '../src/views/cfdi/useCfdiUploadAndExport';
import { readSelection } from '../src/views/cfdi/vaultFiles';
import { localApiClient } from '../src/lib/api-client';
import { useVaultDialogs } from '../src/views/cfdi/useVaultDialogs';
import { useTablaCfdi } from '../src/views/cfdi/CfdiTable';
import { TablaCfdiContenido } from '../src/views/cfdi/TablaCfdiContenido';
import { ListBlocks, useListBlock } from '../src/components/ListBlocks';
import { useJournal } from '../src/views/polizas/useJournal';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';

const ids=Array.from({length:205},(_,i)=>'v'+i);
const docs=ids.map((id,i)=>makeCfdi({id,folio:String(i),xmlRaw:i===202?'':'<doc id="'+id+'"/>'}));
function replace(obj:object,key:string,value:unknown){
  const before=Object.getOwnPropertyDescriptor(obj,key);
  Object.defineProperty(obj,key,{value,configurable:true});
  return ()=>{if(before)Object.defineProperty(obj,key,before);else Reflect.deleteProperty(obj,key);};
}

test('Nómina muestra cincuenta recibos y permite llegar al último sin truncar los totales', () => {
  const extended = computePayrollExtendedAmarre({ cfdis: [], trialBalance: [], ejercicio: 2026, periodo: 10 });
  extended.receipts = Array.from({ length: 51 }, (_, i) => ({
    cfdiId: String(i), uuid: String(i), serieFolio: 'F' + i, fecha: '2026-10-03', rfc: 'AAA010101AAA',
    nombre: 'Persona-' + i, numDiasPagados: 15, sbc: 100, percepciones: 1500, gravado: 1500, exento: 0,
    subsidio: 0, isrRetenido: 150, imssObrero: 50, netoPagado: 1300
  }));
  function Expanded({ last }: { last: boolean }) {
    const tree = NominaReceiptsTable({ extended });
    const trigger = controls(tree, Button)[0];
    if (trigger && !trigger['aria-expanded']) Reflect.apply(trigger.onClick!, null, []);
    const nav = controls(tree, ListBlocks)[0];
    if (nav && last && nav.block.page === 0) nav.block.go(1);
    return tree;
  }
  expect(render(<Expanded last={false} />)).toContain('1–50 de 51');
  const html = render(<Expanded last />);
  expect(html).toContain('Persona-50');
  expect(html).not.toContain('Persona-49');
  expect(extended.receipts.length).toBe(51);
});

test('CSV conserva las 205 coincidencias, ZIP solo las elegidas y un fallo cancela la descarga',async()=>{
  const batches:number[]=[];
  const spy=spyOn(localApiClient,'getVaultRows').mockImplementation(async(_c,keys)=>{
    batches.push(keys.length);
    return keys.map(k=>docs[Number(k.slice(1))]!);
  });
  const blobs:Blob[]=[];
  const disposeUrl=replace(URL,'createObjectURL',(blob:Blob)=>{blobs.push(blob);return 'blob:demo';});
  let disposeDoc=()=>{};
  try{
    const selection=await readSelection(company.id,ids,new AbortController().signal);
    expect(selection.map(d=>d.id)).toEqual(ids);
    expect(batches).toEqual([100,100,5]);
    const hook=screenState(()=>useCfdiUploadAndExport({
      activeCompanyId:company.id,currentYear:2025,currentPeriod:10,isReadOnlyClient:false,
      filteredCfdis:docs.slice(0,50),selectedCfdiIds:new Set(['v1','v201','v202']),exportIds:ids,
      uploadSingleXml:async()=>{}
    }));
    disposeDoc=replace(globalThis,'document',{createElement:()=>({click(){}}),getElementById:()=>null,querySelector:()=>null});
    await hook.handleExportCsv();
    expect((await blobs[0]!.text()).split('\r\n')).toHaveLength(206);
    await hook.handleExportZipSelected();
    const zip=unzipSync(new Uint8Array(await blobs[1]!.arrayBuffer()));
    expect(Object.keys(zip)).toHaveLength(2);
    expect(Object.values(zip).map(v=>strFromU8(v))).toEqual(['<doc id="v1"/>','<doc id="v201"/>']);
    spy.mockRejectedValueOnce(Error('Bloque no disponible'));
    await hook.handleExportZipSelected();
    expect(blobs.length).toBe(2);
  } finally {disposeDoc();disposeUrl();spy.mockRestore();}
});

test('Una respuesta incompleta mantiene el espacio de la fila y permite cancelar la vista previa',()=>{
  const block=screenState(()=>useListBlock(205,'empresa'));
  expect(render(<ListBlocks block={block} label="Resultados"/>)).toContain('1–50 de 205');
  block.go(1);
  const manager=screenState(useVistaBoveda);
  const view={ids,count:ids.length,key:'K',locate:()=>{}};
  const dialogs=screenState(()=>useVaultDialogs(company.id,view,new Set(ids),true,false));
  const html=render(<DialogosDeComprobantes {...manager} vaultWindow={view} isBatchPreviewOpen dialogs={dialogs}/>);
  expect(html).toContain('Consultando comprobantes');
  expect(html).toContain('Cancelar');
  const noop=()=>{};
  const table=screenState(()=>useTablaCfdi({vaultWindow:view,isLoading:false,filteredCfdis:[],selectedCfdiIds:new Set(),
    toggleSelectAll:noop,toggleSelectOne:noop,copiedUuid:null,handleCopyUuid:noop,onPreviewInvoice:noop,
    onOpenContabilizarModal:noop,onOpenXmlViewer:noop,onVerifySat:noop,isVerifySatPending:false,confirmDeleteCfdiId:null,
    setConfirmDeleteCfdiId:noop,onConfirmDelete:noop,isDeletePending:false,isPeriodLocked:false,
    filteredTotals:{subtotal:0,iva:0,retenciones:0,total:0}}));
  const row={index:100,start:7200,end:7272,size:72,key:100,lane:0};
  expect(render(<TablaCfdiContenido {...table} virtualRows={[row]}/>)).toContain('Cargando comprobante');
});

test('El índice precargado alimenta el total y mantiene páginas y descargas independientes',async()=>{
  const client=fiscalClient();
  const key=JSON.stringify([company.id,'/OWNER/false',defaultVaultQuery(2025,10)]);
  const index={ids,year:205,month:205,issued:20,received:185,invalid:0,pending:ids,cancelled:[],
    totals:{subtotal:200,iva:32,retenciones:0,total:232}};
  client.setQueryData(['cfdis',company.id,'index',key],index);
  const options={linked:null,filterTipo:'ALL' as const,originFilter:'ALL' as const,parsedMin:null,parsedMax:null,searchQuery:''};
  const filters={year:2025,month:10,from:10,to:10,kind:'ALL',origin:'ALL',min:null,max:null,search:'',target:null};
  const journalKey=JSON.stringify([undefined,'OWNER',false,company.id,filters]);
  client.setQueryData(['polizas',company.id,2025,10,'index',journalKey],
    {ids,total:205,linked:0,periods:{10:205},types:{},last:{},totals:{cargos:2,abonos:2}});
  const SAMPLE_POLIZA=(await guestDemoApi.getPolizas((await guestDemoApi.getCompanies())[0]!.id))[0]!;
  const journal=spyOn(localApiClient,'getJournalRows').mockImplementation(async(_co,keys)=>keys.map(id=>({...SAMPLE_POLIZA,id})));
  const docsSpy=spyOn(localApiClient,'getCfdis').mockResolvedValue(docs);
  const capture:Array<{vault:ReturnType<typeof useVistaBoveda>,pol:ReturnType<typeof useJournal>}>=[];
  function Capture(){
    capture.push({vault:useVistaBoveda(),pol:useJournal(company.id,2025,10,10,10,true,options)});
    return null;
  }
  const dispose=replace(globalThis,'window',{location:new URL('http://localhost/add'),addEventListener(){},removeEventListener(){}});
  try{
    render(<Capture/>,false,client,'/add');
    const {vault,pol}=capture[0]!;
    expect(vault.vaultIndex?.ids.length).toBe(205);
    expect(vault.filteredTotals.total).toBe(232);
    expect(pol.block.pages).toBe(5);
    expect((await pol.readAll([])).length).toBe(205);
    expect(journal).toHaveBeenCalledTimes(3);
    await vault.openContabilizarModal(makeCfdi({tipoComprobante:'E'}));
    docsSpy.mockRejectedValueOnce(Error('Sin permiso'));
    await vault.openContabilizarModal(makeCfdi({tipoComprobante:'P'}));
    expect(docsSpy).toHaveBeenCalled();
  } finally {dispose();journal.mockRestore();docsSpy.mockRestore();}
});

test('La impresión y el CSV de pólizas usan todas las páginas y cancelan ante un bloque perdido',async()=>{
  const client=fiscalClient();
  const filters={year:2025,month:10,from:10,to:10,kind:'ALL',origin:'ALL',min:null,max:null,search:'',target:null};
  const key=JSON.stringify([undefined,'OWNER',false,company.id,filters]);
  const prefix=['polizas',company.id,2025,10];
  const timestamp=Date.now();
  const sample=(await guestDemoApi.getPolizas((await guestDemoApi.getCompanies())[0]!.id))[0]!;
  const rows=ids.map(id=>({...sample,id,companyId:company.id,ejercicio:2025,periodo:10}));
  client.setQueryData([...prefix,'index',key],{ids,total:205,linked:0,periods:{10:205},types:{},last:{},totals:{cargos:2,abonos:2}},{updatedAt:timestamp});
  client.setQueryData([...prefix,'page',key,ids.slice(0,50),timestamp],rows.slice(0,50));
  const pages=spyOn(localApiClient,'getJournalRows').mockImplementation(async(_company,keys)=>rows.filter(p=>keys.includes(p.id)));
  const csv=spyOn(csvDocument,'exportPolizasCsv').mockImplementation(()=>{});
  const print=spyOn(printDocument,'printPolizasFormalPdf').mockReturnValue(true);
  const calls:Array<()=>void>=[];
  const data:ReturnType<typeof usePolizasManager>[]=[];
  function Capture(){
    data.push(usePolizasManager());
    const element=PolizasView();
    const bar=controls(element,PolizasFilterBar)[0]!;
    calls.push(()=>bar.onPrintPdf?.());
    return null;
  }
  const win={location:new URL('http://localhost/polizas'),open:()=>({document:{body:{textContent:''}},close(){}})};
  const dispose=replace(globalThis,'window',win);
  try{
    render(<Capture/>,false,client,'/polizas');
    const model=data[0]!;
    expect(model.filteredPolizas).toHaveLength(50);
    await model.handleExportPolizasCsv();
    expect(csv.mock.calls[0]?.[0]).toHaveLength(205);
    calls[0]!();
    await Bun.sleep(5);
    expect(print.mock.calls[0]?.[0]).toHaveLength(205);
    pages.mockRejectedValueOnce(Error('sin conexión'));
    await model.handleExportPolizasCsv();
    expect(csv).toHaveBeenCalledTimes(1);
    pages.mockRejectedValueOnce(Error('sin conexión'));
    calls[0]!();
    await Bun.sleep(5);
    expect(print).toHaveBeenCalledTimes(1);
  } finally {dispose();pages.mockRestore();csv.mockRestore();print.mockRestore();}
});
