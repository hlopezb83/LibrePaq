import {expect,mock,spyOn,test} from 'bun:test';
import {Button,IconButton} from '../src/components/ui';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import {useInspectorCfdi} from '../src/views/cfdi/preview/CfdiInvoicePreviewModal';
import {InspectorCfdiContenido} from '../src/views/cfdi/preview/InspectorCfdiContenido';
import {useVistaXml} from '../src/views/cfdi/preview/CfdiXmlTab';
import {usePolizaComprobante} from '../src/views/cfdi/preview/CfdiPolizaTab';
import {exercise} from './fiscal-bancos-transiciones';
import {controls} from './fiscal-bancos-elementos';
import {render} from './fiscal-bancos-render';
import {fiscalClient} from './fiscal-bancos-escenarios';
import {doc,noop} from './cfdi-escenarios';
import {invoice} from './cfdi-consulta-datos';
import {reportData} from './reportes-escenarios';
import {replace} from './recorrido-archivos';

const {current,polizas}=reportData();
const accounts=current.trialBalance.filter(a=>a.isAffectable && a.code!=='102-01-002')
  .map(a=>({...a,companyId:invoice.companyId}));
const original={cfdi:invoice,accounts,onClose:noop};

test('El inspector dirige a la contabilización con el documento visible y bloquea la acción en consulta',async()=>{
  const onClose=mock(noop),onContabilizar=mock(noop),onDownloadXml=mock(noop);
  for(const locked of [true,false]){
    const states=exercise(()=>useInspectorCfdi({...original,onClose,onContabilizar,onDownloadXml,
      isReadOnlyClient:locked}),[s=>s.setActiveTab('POLIZA'),s=>s.setActiveTab('XML')],
      undefined,deps=>deps[0]===invoice||deps[0]===invoice.id);
    const first=states[0]!;
    expect(first.autoPlan?.movements.length).toBeGreaterThan(1);
    const header=InspectorCfdiContenido(first).props.headerExtra;
    const action=controls(header,Button)[0]!;
    expect(action.disabled).toBe(locked);
    Reflect.apply(action.onClick!,undefined,[{}]);
    if(locked){
      expect(onContabilizar).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    }else{
      expect(onContabilizar).toHaveBeenCalledWith(invoice);
      expect(onClose).toHaveBeenCalledTimes(1);
    }
    const xml=controls(header,IconButton).find(b=>b.ariaLabel==='Descargar XML original')!;
    await Reflect.apply(xml.onClick!,undefined,[{}]);
    expect(onDownloadXml).toHaveBeenCalledWith(invoice);
    expect(render(InspectorCfdiContenido(states[1]!))).toContain('Vista Previa Sugerida');
    const last=InspectorCfdiContenido(states[2]!);
    expect(render(last)).toContain('Estructura Jerárquica del XML');
    const print=mock(noop);
    const restoreWindow=replace(globalThis,'window',{print});
    const restoreFrame=replace(globalThis,'requestAnimationFrame',(fn:()=>void)=>fn());
    try{
      const button=controls(last.props.headerExtra,IconButton).find(b=>b.ariaLabel==='Imprimir factura')!;
      Reflect.apply(button.onClick!,undefined,[{}]);
      expect(print).toHaveBeenCalledTimes(1);
    }finally{restoreFrame();restoreWindow();}
  }
});

test('El gasto internacional de LibreCarga ofrece el PDF original sin reconstruir ni consultar XML',()=>{
  const cfdi={...doc,uuid:'EXT-LC-'+'F'.repeat(64),isForeignNoCfdi:true,polizaId:'p1'};
  const get=mock<typeof localApiClient.getCfdiXml>().mockResolvedValue('');
  const spies=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getCfdiXml').mockImplementation(get));
  try{
    for(const isReadOnlyClient of [false,true]){
      const [state]=exercise(()=>useInspectorCfdi({cfdi,isReadOnlyClient,onClose:noop,onDownloadXml:noop}),
        [noop],undefined,deps=>deps[0]===cfdi.id);
      expect(state!.fromLibreCarga).toBe(true);
      const html=render(InspectorCfdiContenido(state!),isReadOnlyClient);
      expect(html).toContain('Documento extranjero sin CFDI');
      expect(html.includes('Descargar PDF original')).toBe(!isReadOnlyClient);
      expect(html).not.toContain('Descargar XML original');
      expect(html).not.toContain('Nodos XML');
      expect(html).not.toContain('Verificar CFDI en portal del SAT');
    }
    expect(get).not.toHaveBeenCalled();
  }finally{for(const spy of spies)spy.mockRestore();}
});

test('Cuando existe póliza guardada se muestran sus movimientos y se ignora el asiento sugerido',()=>{
  const saved=polizas[0]!;
  const cfdi={...doc,companyId:saved.companyId,polizaId:saved.id};
  const q=fiscalClient();
  q.setQueryData(['poliza-preview',cfdi.companyId,saved.id],saved);
  const [plan]=exercise(()=>useInspectorCfdi(original),[]);
  const [state]=exercise(()=>usePolizaComprobante({cfdi,autoPlan:plan!.autoPlan,onClose:noop}),[],q);
  expect(state!.showEstimatedNotice).toBe(false);
  expect(state!.activeConcept).toBe(saved.concepto);
  const totals=state!.activeMovements.map(m=>[m.cargo,m.abono]);
  expect(totals).toEqual(saved.movements.map(m=>[m.cargo,m.abono]));
  expect(state!.activeMovements.some(m=>m.cargo===invoice.total)).toBe(false);
});

test('La pestaña XML filtra por atributos, diferencia originales de reconstruidos y delega el reintento',()=>{
  const base={cfdi:invoice,copiedText:null,copyToClipboard:noop};
  const [,found,empty]=exercise(()=>useVistaXml(base),[
    s=>{s.setViewMode('RAW');s.setXmlSearch('Flete');},s=>s.setXmlSearch('Desconocido')
  ],undefined,deps=>deps[0]===invoice.id);
  expect(found!.filteredRawXml).toContain('78101800');
  expect(found!.filteredRawXml).not.toContain('Receptor');
  expect(found!.filteredConceptos).toHaveLength(1);
  expect(found!.isReconstructed).toBe(false);
  expect(empty!.filteredRawXml).toContain('Sin coincidencias');
  expect(empty!.hasAnyMatchingNode).toBe(false);
  const onRetryXml=mock(noop);
  const [reconstructed]=exercise(()=>useVistaXml({...base,cfdi:doc,onRetryXml,
    isLoadingXml:false,xmlError:'Bóveda sin conexión'}),[]);
  expect(reconstructed!.isReconstructed).toBe(true);
  expect(reconstructed!.effectiveXmlError).toContain('sin conexión');
  reconstructed!.handleRetryXml();
  expect(onRetryXml).toHaveBeenCalledTimes(1);
});
