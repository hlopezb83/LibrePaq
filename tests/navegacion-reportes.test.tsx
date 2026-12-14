import {test,expect} from 'bun:test';
import {render,screenState} from './fiscal-bancos-render';
import {controls} from './fiscal-bancos-elementos';
import {reportData} from './reportes-escenarios';
import {useVistaReportes} from '../src/views/ReportesView';
import {EstadoDeReportes} from '../src/views/EstadoDeReportes';
import {useVistaBoveda} from '../src/views/AddCfdiView';
import {DialogosDeComprobantes} from '../src/views/DialogosDeComprobantes';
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
