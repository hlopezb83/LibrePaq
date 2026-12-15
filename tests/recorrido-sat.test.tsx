import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import {useSatSoapFielManager} from '../src/views/cfdi/sat-soap/useSatSoapFielManager';
import {
  executeSatSoapDownloadWithSummary,fileToBase64,triggerDownloadBase64File
} from '../src/views/cfdi/sat-soap/satSoapHelpers';
import {exercise} from './fiscal-bancos-transiciones';
import {invoice,requests,requestParams} from './cfdi-consulta-datos';
import {download,replace} from './recorrido-archivos';

const received=requests[0]!;
const emitted={...received,id:'emitida',idSolicitudSat:'EMITIDA-SIMULADA',tipoSolicitud:'EMITIDOS' as const};
const range={companyId:received.companyId,tipoSolicitud:'AMBOS' as const,
  fechaInicial:received.fechaInicial,fechaFinal:received.fechaFinal,modoEjecucion:'SANDBOX_CRYPTO' as const};
const status={
  companyId:received.companyId,hasCredentials:true,rfcTitular:requestParams.companyRfc,nombreTitular:'Prueba',
  numeroSerieCertificado:'123',validFrom:'2024-01-01',validTo:'2035-01-01',isExpired:false,
  sha1Fingerprint:null,certificateBase64:null,updatedAt:null
};

function setup(isReadOnlyClient=false,isDemoCompany=true){
  const feedback=mock((_message:string)=>{});
  const state=exercise(()=>useSatSoapFielManager({...requestParams,isDemoCompany,
    onDownloadSuccess:feedback,isReadOnlyClient}),[])[0]!;
  const verify=mock<typeof localApiClient.verifyPendingSatRequests>();
  const submit=mock<typeof localApiClient.executeSatSoapDownload>();
  const save=mock<typeof localApiClient.saveFielCredentials>();
  const generate=mock<typeof localApiClient.generateTestFiel>();
  const error=spyOn(toast,'error').mockReturnValue('error');
  const success=spyOn(toast,'success').mockReturnValue('correcto');
  const warning=spyOn(toast,'warning').mockReturnValue('alerta');
  const info=spyOn(toast,'info').mockReturnValue('estado');
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'verifyPendingSatRequests').mockImplementation(verify),
    spyOn(api,'executeSatSoapDownload').mockImplementation(submit),
    spyOn(api,'saveFielCredentials').mockImplementation(save),
    spyOn(api,'generateTestFiel').mockImplementation(generate)
  ]);
  return {state,verify,submit,save,generate,feedback,error,success,warning,info,
    restore:()=>{for(const spy of [...spies,error,success,warning,info])spy.mockRestore();}};
}

test('Dos respuestas inmediatas sin folio no anuncian paquetes pendientes', async () => {
  const p = setup(false, false);
  const restore = replace(globalThis, 'window', {location:{hostname:'localhost', search:'?cloud=true'}});
  try {
    const records = [received, emitted].map(r => ({
      ...r, estadoSolicitud:'TERMINADA' as const, codigoEstadoSat:'5004', cfdisDescargados:0, idSolicitudSat:''
    }));
    p.submit.mockResolvedValue({requestRecord:records[0]!, requestRecords:records, downloadedCfdis:[]});
    await p.state.soapDownloadMutation.mutateAsync();
    const message = p.feedback.mock.calls[0]?.[0];
    expect(message).toContain('0 comprobantes');
    expect(message).toContain('Emitidas');
    expect(message).toContain('Recibidas');
    expect(message).not.toMatch(/preparando|folio/i);
  } finally { restore(); p.restore(); }
});

test('Solo lectura bloquea verificar, solicitar y cambiar e.firma antes de ejecutar el cliente',async()=>{
  const p=setup(true);
  try{
    p.state.handleVerifyPending();
    for(const mutation of [p.state.verifyPendingMutation,p.state.soapDownloadMutation,
      p.state.saveFielMutation,p.state.generateTestFielMutation]){
      await expect(mutation.mutateAsync()).rejects.toThrow('solo lectura');
    }
    for(const call of [p.verify,p.submit,p.save,p.generate,p.feedback])expect(call).not.toHaveBeenCalled();
  }finally{p.restore();}
});

test('Verificar SAT indica rechazo, cola, error y descarga, y evita verificar dos veces en paralelo',async()=>{
  const p=setup();
  const run=p.state.verifyPendingMutation.mutateAsync;
  const base={ok:true,updatedCount:0,downloadedCount:0,message:''};
  try{
    p.verify.mockResolvedValueOnce({...base,pendingCount:1});
    await Promise.all([run(),run()]);
    expect(p.verify).toHaveBeenCalledTimes(1);
    expect(p.verify).toHaveBeenCalledWith(received.companyId);
    expect(p.info.mock.calls[0]?.[0]).toContain('Proceso');
    p.verify.mockResolvedValueOnce({...base,rejectedCount:1,message:'Límite'});
    await run();
    expect(p.warning.mock.calls[0]?.[0]).toContain('Aviso');
    p.verify.mockResolvedValueOnce({...base,ok:false,message:'Servicio pendiente'});
    await run();
    expect(p.error.mock.calls[0]?.[0]).toContain('verificar');
    p.verify.mockResolvedValueOnce({...base,downloadedCount:3,updatedCount:1});
    await run();
    expect(p.success.mock.calls[0]?.[0]).toContain('Exitosa');
    p.verify.mockResolvedValueOnce(base);
    await run();
    expect(p.info.mock.calls[1]?.[0]).toContain('Verificación SAT');
  }finally{p.restore();}
});

test('Guardar y generar comparten el candado de e.firma y lo liberan al fallar',async()=>{
  const p=setup();
  const generatedFiles={cerBase64:'Y2Vy',keyBase64:'a2V5',passphrase:'simulada'};
  try{
    p.save.mockRejectedValueOnce(Error('Certificado vencido'));
    const first=p.state.saveFielMutation.mutateAsync();
    await p.state.generateTestFielMutation.mutateAsync();
    await expect(first).rejects.toThrow('vencido');
    expect(p.generate).not.toHaveBeenCalled();
    p.generate.mockResolvedValueOnce({status,generatedFiles});
    expect((await p.state.generateTestFielMutation.mutateAsync()).res.generatedFiles).toEqual(generatedFiles);
    p.save.mockResolvedValueOnce(status);
    const saved=await p.state.saveFielMutation.mutateAsync();
    expect(saved.targetCompanyId).toBe(received.companyId);
    expect(saved.saved.rfcTitular).toBe(requestParams.companyRfc);
  }finally{p.restore();}
});

test('Con solicitud doble local se integra el paquete recibido aunque falle el emitido',async()=>{
  const p=setup();
  const restore=replace(globalThis,'window',{location:{hostname:'localhost',search:''}});
  try{
    p.submit.mockResolvedValueOnce({requestRecord:received,downloadedCfdis:[invoice]})
      .mockRejectedValueOnce(Error('Límite de emitidos'));
    const [result]=await Promise.all([p.state.soapDownloadMutation.mutateAsync(),
      p.state.soapDownloadMutation.mutateAsync()]);
    expect(p.submit.mock.calls.map(([payload])=>payload.tipoSolicitud)).toEqual(['RECIBIDOS','EMITIDOS']);
    expect(result).toMatchObject({totalCount:1,receivedRecord:received,partialError:'Emitidas falló (Límite de emitidos)'});
    expect(p.warning.mock.calls[0]?.[0]).toContain('Parcial');
    expect(p.feedback.mock.calls[0]?.[0]).toContain('1 factura(s)');
  }finally{restore();p.restore();}
});

test('La nube envía una petición combinada y conserva los folios de ambos sentidos',async()=>{
  const executeDownload=mock(async (_params:unknown)=>({
    requestRecord:received,requestRecords:[emitted,received],downloadedCfdis:[invoice],
    partialErrors:[{tipoSolicitud:'RECIBIDOS',error:'Interrupción'}]
  }));
  const result=await executeSatSoapDownloadWithSummary({...range,isLocal:false,executeDownload});
  expect(executeDownload).toHaveBeenCalledTimes(1);
  expect(executeDownload.mock.calls[0]?.[0]).toMatchObject(range);
  expect(result).toMatchObject({receivedRecord:received,emittedRecord:emitted,totalCount:1,
    partialError:'RECIBIDOS falló (Interrupción)'});
  const single=await executeSatSoapDownloadWithSummary({...range,tipoSolicitud:'EMITIDOS',
    executeDownload:async()=>({requestRecord:emitted,downloadedCfdis:[]})});
  expect(single.emittedRecord).toEqual(emitted);
  expect(single.receivedRecord).toBeUndefined();
  expect(single.totalCount).toBe(0);
});

test('El certificado de prueba preserva los bytes del archivo y reporta fallos de lectura',async()=>{
  class Reader {
    onload=()=>{};
    onerror=()=>{};
    result='';
    readAsDataURL(file:File){
      if(!file.size)return this.onerror();
      void file.arrayBuffer().then(buffer=>{
        this.result='data:application/octet-stream;base64,'+Buffer.from(buffer).toString('base64');
        this.onload();
      });
    }
  }
  const restore=replace(globalThis,'FileReader',Reader);
  try{
    const bytes=new Uint8Array([0,1,10,127,255]);
    const encoded=await fileToBase64(new File([bytes],'demo.cer'));
    const x=await download(()=>triggerDownloadBase64File('demo.cer',encoded));
    expect(x.name).toBe('demo.cer');
    expect(new Uint8Array(await x.blob.arrayBuffer())).toEqual(bytes);
    await expect(fileToBase64(new File([],'vacio.cer'))).rejects.toThrow('vacio.cer');
  }finally{restore();}
});
