import {expect,mock,test} from 'bun:test';
import {SatSoapDownloadCard} from '../src/views/cfdi/sat-soap/SatSoapDownloadCard';
import {SatCelebrationSuccessCard} from '../src/views/cfdi/sat-soap/SatCelebrationSuccessCard';
import {summarizeSatRequestsForRange} from '../src/views/cfdi/sat-soap/resumenSolicitudesSat';
import {Button,InlineConfirm} from '../src/components/ui';
import {render} from './fiscal-bancos-render';
import {controls} from './fiscal-bancos-elementos';
import {exercise} from './fiscal-bancos-transiciones';
import {requests} from './cfdi-consulta-datos';
import {noop} from './cfdi-escenarios';

const received={...requests[0]!,estadoSolicitud:'TERMINADA' as const,modoEjecucion:'SAT_LIVE' as const};
const sent={...received,id:'emitida',tipoSolicitud:'EMITIDOS' as const,idSolicitudSat:'FOLIO-EMITIDO',cfdisDescargados:7};
const prior={...received,id:'previa',idSolicitudSat:'ANTERIOR',fechaInicial:'2025-09-01',
  fechaFinal:'2025-09-30',cfdisDescargados:87,createdAt:'2025-09-30T10:00:00Z'};
const pending={...sent,id:'en-curso',estadoSolicitud:'EN_PROCESO' as const,cfdisDescargados:0};
const failed={...received,id:'error',estadoSolicitud:'ERROR' as const,codigoEstadoSat:'5001',idSolicitudSat:'ERROR-001'};
const scope={fechaInicial:received.fechaInicial,fechaFinal:received.fechaFinal,
  tipoSolicitud:received.tipoSolicitud,dismissedErrorId:null};
const card={...scope,setFechaInicial:noop,setFechaFinal:noop,setTipoSolicitud:noop,
  modoEjecucion:received.modoEjecucion,setModoEjecucion:noop,hasCredentials:true,
  soapDownloadMutation:{isPending:false,mutate:noop}};

test('Una descarga vacía no hereda el total histórico ni acredita el sentido no solicitado',()=>{
  const satRequests=[received,prior];
  const empty=summarizeSatRequestsForRange({...scope,satRequests});
  expect(empty.periodDownloadedCount).toBe(0);
  expect(empty.totalDownloaded).toBe(0);
  expect(empty.latestCompleted).toEqual(received);
  const other=summarizeSatRequestsForRange({...scope,satRequests,tipoSolicitud:'EMITIDOS'});
  expect(other.latestCompleted).toBeUndefined();
  expect(other.existingCompletedInPeriod).toBeUndefined();
  expect(other.totalDownloaded).toBe(0);
  const html=render(<SatSoapDownloadCard {...card} satRequests={satRequests}/>);
  expect(html).toContain('No se descargaron comprobantes');
  expect(html).not.toContain('100% al corriente');
  expect(html).not.toContain('87 comprobante');
  expect(html).not.toContain('Todas las facturas');
  expect(render(<SatSoapDownloadCard {...card} tipoSolicitud="EMITIDOS" satRequests={satRequests}/>))
    .not.toContain('Descarga completada');
});

test('Las solicitudes de otro rango o sentido no ocultan errores ni bloquean la consulta',()=>{
  const previousPending={...prior,estadoSolicitud:'ACEPTADA' as const};
  const result=summarizeSatRequestsForRange({...scope,satRequests:[previousPending,pending,sent,failed]});
  expect(result.pendingRequests).toEqual([]);
  expect(result.activePendingInPeriod).toBeUndefined();
  expect(result.relevantError).toEqual(failed);
  expect(result.latestCompleted).toBeUndefined();
  const combined=summarizeSatRequestsForRange({...scope,tipoSolicitud:'AMBOS',satRequests:[pending,failed]});
  expect(combined.pendingRequests).toEqual([pending]);
  expect(combined.activePendingInPeriod).toEqual(pending);
  expect(combined.relevantError).toEqual(failed);
  const html=render(<SatSoapDownloadCard {...card} tipoSolicitud="AMBOS" satRequests={[pending,failed]}/>);
  expect(html).toContain('Solicitud en curso');
  expect(html).toContain(failed.idSolicitudSat);
  const dismissed=summarizeSatRequestsForRange({...scope,satRequests:[failed],dismissedErrorId:failed.id});
  expect(dismissed.relevantError).toBeUndefined();
});

test('Al solicitar ambos sentidos un folio completado no silencia la descarga parcial del otro',()=>{
  const rec={...received,cfdisDescargados:3};
  const partial={...failed,estadoSolicitud:'ERROR_LIMITE' as const,cfdisDescargados:2};
  const args={...scope,tipoSolicitud:'AMBOS' as const};
  const result=summarizeSatRequestsForRange({...args,satRequests:[rec,sent,prior]});
  expect(result.totalDownloaded).toBe(10);
  const mixed=summarizeSatRequestsForRange({...args,satRequests:[sent,failed]});
  expect(mixed.relevantError).toEqual(failed);
  const html=render(<SatSoapDownloadCard {...card} tipoSolicitud="AMBOS" satRequests={[sent,partial]}/>);
  expect(html).toContain('Descarga SAT parcial (2 comprobantes integrados)');
  expect(html).not.toContain('Descarga completada');
});

test('Las simulaciones quedan fuera del resumen oficial y una nueva solicitud sustituye la alerta anterior',()=>{
  const demo={...received,modoEjecucion:'SANDBOX_CRYPTO' as const,cfdisDescargados:35};
  const html=render(<SatSoapDownloadCard {...card} satRequests={[demo]}/>);
  expect(html).not.toContain('35 comprobantes');
  const sandbox=render(<SatSoapDownloadCard {...card} satRequests={[demo]} isDemoCompany modoEjecucion="SANDBOX_CRYPTO"/>);
  expect(sandbox).toContain('35 comprobantes');
  expect(sandbox).toContain('Simulación');
  const later={...received,id:'nueva',cfdisDescargados:1,createdAt:'2025-11-01T01:00:00Z'};
  const fixed=summarizeSatRequestsForRange({...scope,satRequests:[failed,later]});
  expect(fixed.relevantError).toBeUndefined();
  expect(fixed.latestCompleted).toEqual(later);
  const earlier={...received,id:'duplicada',cfdisDescargados:6};
  const repeated=summarizeSatRequestsForRange({...scope,satRequests:[earlier,later]});
  expect(repeated.totalDownloaded).toBe(1);
  expect(repeated.latestCompleted).toBe(later);
  const retry={...failed,createdAt:'2025-11-02T01:00:00Z'};
  const result=summarizeSatRequestsForRange({...scope,satRequests:[later,retry]});
  expect(result.relevantError).toEqual(retry);
  const single=render(<SatSoapDownloadCard {...card} satRequests={[later]}/>);
  expect(single).toContain('1 comprobante');
  expect(single).not.toContain('1 comprobantes');
});

test('La propuesta de contabilización del periodo requiere confirmación y respeta el bloqueo',()=>{
  const onBatchAutoPoliza=mock(noop);
  const params={latestCompleted:sent,totalDownloaded:7,pendingCfdisCount:2,onBatchAutoPoliza,
    batchGroupingMode:'BY_RFC' as const};
  const [initial,confirm]=exercise(()=>SatCelebrationSuccessCard(params),[
    tree=>Reflect.apply(controls(tree,Button)[0]!.onClick!,undefined,[{}])
  ]);
  expect(render(initial)).toContain('2 facturas');
  expect(onBatchAutoPoliza).not.toHaveBeenCalled();
  const inline=controls(confirm,InlineConfirm)[0]!;
  expect(inline.message).toContain('Concentrada por RFC');
  inline.onConfirm();
  expect(onBatchAutoPoliza).toHaveBeenCalledTimes(1);
  for(const guard of [{isPeriodLocked:true},{isReadOnlyClient:true}]){
    const [blocked]=exercise(()=>SatCelebrationSuccessCard({...params,...guard}),[]);
    expect(controls(blocked,Button)[0]!.disabled).toBe(true);
  }
});
