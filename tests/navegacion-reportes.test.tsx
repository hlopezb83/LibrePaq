import {test,expect} from 'bun:test';
import {render,screenState} from './fiscal-bancos-render';
import {controls} from './fiscal-bancos-elementos';
import {reportData} from './reportes-escenarios';
import {useVistaReportes} from '../src/views/ReportesView';
import {EstadoDeReportes} from '../src/views/EstadoDeReportes';
import {useVistaBoveda} from '../src/views/AddCfdiView';
import {DialogosDeComprobantes} from '../src/views/DialogosDeComprobantes';
import {exercise} from './fiscal-bancos-transiciones';
import {replace} from './recorrido-archivos';
import {CfdiTable} from '../src/views/cfdi/CfdiTable';
import {VistaBoveda} from '../src/views/VistaBoveda';
import {CfdiBatchPreviewModal} from '../src/views/cfdi/CfdiBatchPreviewModal';
import {CfdiContabilizarModal} from '../src/views/cfdi/CfdiContabilizarModal';
import {useVistaFiscal} from '../src/views/DiotBancosView';
import {BancosYDeclaracion} from '../src/views/BancosYDeclaracion';
import {DiotDeclaracionTab} from '../src/views/fiscal-bancos/DiotDeclaracionTab';
import {diot} from './fiscal-bancos-escenarios';
import {doc} from './cfdi-escenarios';

test('Las ocho pestañas de estados financieros reciben el periodo y sus informes',()=>{
  const {current,prev,client}=reportData();
  const model=screenState(useVistaReportes);
  const state={...model,data:current,prevReports:prev,isLoading:false,isError:false};
  for(const id of ['BALANZA','RESULTADOS','BALANCE','AUXILIARES','FLUJOS_CAPITAL','ANUAL','ANEXO24','ENTREGABLES'] as const){
    const html=render(<EstadoDeReportes {...state} activeTab={id} safeActiveTab={id}/>,false,client(),'/reportes');
    expect(html).toContain('id="report-panel-'+id+'"');
    expect(html).not.toContain('NaN');
  }
  expect(render(<EstadoDeReportes {...state} isError error={new Error('Error de comunicación')}/>)).toContain('Reintentar cálculo');
  expect(render(<EstadoDeReportes {...state} pendingTab="ANUAL"/>)).toContain('alert');
});
test('La solicitud de clasificación desde DIOT conserva la operación y abre el padrón',()=>{
  const model=screenState(useVistaFiscal);
  const values:unknown[]=[];
  const tree=BancosYDeclaracion({...model,safeActiveTab:'DIOT',isPartnerPortal:false,diotData:diot,
    setActiveTab:tab=>values.push(tab),setClassifySupplierRequest:row=>values.push(row)});
  const tab=controls(tree,DiotDeclaracionTab)[0]!;
  tab.onClassifySupplier?.({...diot.rows[0]!,isEfos:false,efosStatus:'LIMPIO'});
  expect(values[0]).toMatchObject({rfc:diot.rows[0]!.rfc});
  expect(values[1]).toBe('PADRON_RFC');
});
test('Contabilizar desde la bóveda conserva el segmento y deja fuera traslados, cancelados y contabilizados',()=>{
  const state=screenState(useVistaBoveda);
  const single:unknown[]=[],bulk:unknown[]=[];
  const docs=[doc,{...doc,id:'cancelado',statusSat:'CANCELADO' as const},{...doc,id:'pagado',polizaId:'poliza'},
    {...doc,id:'traslado',tipoComprobante:'T' as const}];
  const tree=DialogosDeComprobantes({...state,cfdis:docs,contabilizarCfdi:doc,selectedCfdiIds:new Set(docs.map(c=>c.id)),
    batchSegmentId:'segmento',autoPolizaMutation:{...state.autoPolizaMutation,mutate:o=>single.push(o)},
    batchContabilizarMutation:{...state.batchContabilizarMutation,mutate:o=>bulk.push(o)}});
  controls(tree,CfdiContabilizarModal)[0]!.onConfirm({businessSegmentId:'segmento',deductiblePct:70});
  controls(tree,CfdiBatchPreviewModal)[0]!.onConfirm({allowEfos69B:true});
  expect(single).toMatchObject([{cfdiId:doc.id,businessSegmentId:'segmento',deductiblePct:70}]);
  expect(bulk).toMatchObject([{ids:[doc.id],businessSegmentId:'segmento',allowEfos69B:true}]);
  expect(render(<VistaBoveda {...state} isError error={new Error('Sin conexión')}/>)).toContain('Error al cargar la Bóveda');
});
function conDesplazamiento(test: (events: unknown[], frames: Array<()=>void>) => void) {
  const events: unknown[] = [];
  const frames: Array<()=>void> = [];
  const restoreFrame = replace(globalThis,'requestAnimationFrame',(cb:()=>void)=>frames.push(()=>{
    const restoreDoc = replace(globalThis,'document',{getElementById:(id:string)=>({
      scrollIntoView:(options:ScrollIntoViewOptions)=>events.push([id,options])
    })});
    try { cb(); } finally { restoreDoc(); }
  }));
  try { test(events,frames); } finally { restoreFrame(); }
}

test('Al abrir el SAT se espera al segundo cuadro para desplazar la bóveda al panel de e.firma',()=>{
  const state=screenState(useVistaBoveda);
  conDesplazamiento((events,frames)=>{
    const tree=VistaBoveda({...state,isError:false,setShowSoapFielPanel:show=>events.push(show)});
    controls(tree,CfdiTable)[0]!.onOpenSatDownload!();
    frames.shift()!();
    expect(events).toEqual([true]);
    frames.shift()!();
    expect(events).toEqual([true,['sat-soap-fiel-section',{behavior:'smooth',block:'start'}]]);
    expect(frames).toHaveLength(0);
  });
});

test('Cada alerta del ADD lleva a la tabla con su filtro y solo busca el UUID si hay una cancelación',()=>{
  const alert={checkedCount:2,cancelledWithPolizaCount:1,alerts:[{cfdiId:doc.id,uuid:doc.uuid}]};
  conDesplazamiento((events,frames)=>{
    const states=exercise(useVistaBoveda,[
      s=>{s.setSearchQuery('anterior');s.setTipoFilter('I');},
      s=>s.handleLocateCancelled({...alert,alerts:[]}),
      s=>s.handleLocateInvalidExchangeRate(),
      s=>s.handleLocateCancelled(alert),
      s=>s.handleLocateCancelled({...alert,cancelledWithPolizaCount:2,alerts:[...alert.alerts,{cfdiId:'otro',uuid:'otro'}]})
    ]);
    expect(states[2]).toMatchObject({searchQuery:'anterior',tipoFilter:'I',periodScope:'CURRENT'});
    expect(states[3]).toMatchObject({searchQuery:'',tipoFilter:'ALL',periodScope:'CURRENT',statusSatFilter:'TC_INVALIDO'});
    expect(states[4]).toMatchObject({searchQuery:doc.uuid,periodScope:'ALL',statusSatFilter:'CANCELADO_CON_POLIZA'});
    expect(states[5]).toMatchObject({searchQuery:'',periodScope:'ALL',statusSatFilter:'CANCELADO_CON_POLIZA'});
    expect(events).toEqual([]);
    for(const cb of frames)cb();
    expect(events).toEqual(Array(3).fill(['cfdi-table-wrapper',{behavior:'smooth',block:'start'}]));
  });
});
