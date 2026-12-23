import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {useAddCfdiMutations} from '../src/views/cfdi/useAddCfdiMutations';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import {exercise} from './fiscal-bancos-transiciones';
import {common,doc,noop} from './cfdi-escenarios';

const rejected={cfdiId:'b',uuid:'UUID-2',error:'EFOS_69B_BLOCKED'};
const ids=[doc.id,rejected.cfdiId];

function panel(){
  const selected=mock((_ids:Set<string>)=>{});
  const batch=mock<typeof localApiClient.batchAutoPolizaFromCfdis>()
    .mockImplementation(async (docs,_opts,progress)=>{
      progress?.(docs.length,docs.length);
      return {createdPolizas:[],count:1,failedCount:1,errors:[rejected]};
    });
  const remove=mock<typeof localApiClient.deleteCfdi>()
    .mockImplementation(async id=>{
      if(id===rejected.cfdiId)throw Error('Periodo cerrado');
      return {deleted:true};
    });
  const verify=mock<typeof localApiClient.verifyCfdisSatBatch>();
  const verifyOne=mock<typeof localApiClient.verifyCfdiSatStatus>();
  const error=spyOn(toast,'error').mockReturnValue('error');
  const success=spyOn(toast,'success').mockReturnValue('correcto');
  const warning=spyOn(toast,'warning').mockReturnValue('alerta');
  const info=spyOn(toast,'info').mockReturnValue('estado');
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'batchAutoPolizaFromCfdis').mockImplementation(batch),
    spyOn(api,'deleteCfdi').mockImplementation(remove),
    spyOn(api,'verifyCfdisSatBatch').mockImplementation(verify),
    spyOn(api,'verifyCfdiSatStatus').mockImplementation(verifyOne)
  ]);
  const state=exercise(()=>useAddCfdiMutations({...common,isPeriodLocked:false,
    setConfirmDeleteCfdiId:noop,setSelectedCfdiIds:selected}),[])[0]!;
  return {state,batch,remove,verify,verifyOne,selected,error,success,warning,info,
    restore:()=>{for(const spy of [...spies,error,success,warning,info])spy.mockRestore();}};
}

test('El lote de pólizas conserva agrupación y segmento sin autorizar 69-B implícitamente',async()=>{
  const p=panel();
  try{
    const run=p.state.batchContabilizarMutation;
    const partial=await run.mutateAsync({ids,groupingMode:'BY_RFC',businessSegmentId:'operacion'});
    expect(partial).toMatchObject({targetCompanyId:doc.companyId,failedCount:1,errors:[rejected]});
    expect(p.batch.mock.calls[0]?.[1]).toEqual({groupingMode:'BY_RFC',businessSegmentId:'operacion'});
    expect(p.warning.mock.calls[0]?.[0]).toContain('parcial');
    expect(p.selected).toHaveBeenCalledWith(new Set());
    p.batch.mockResolvedValueOnce({createdPolizas:[],count:0,errors:[rejected]});
    await run.mutateAsync([rejected.cfdiId]);
    expect((p.error.mock.calls[0]?.[1] as { description?: string } | undefined)?.description).toContain('Fallaron');
    p.batch.mockResolvedValueOnce({createdPolizas:[],count:1});
    await run.mutateAsync([doc.id]);
    expect(p.batch.mock.calls[2]?.[1]).toEqual({groupingMode:'PER_CFDI'});
    expect((p.success.mock.calls[0]?.[1] as { description?: string } | undefined)?.description).toContain('1 pólizas');
  }finally{p.restore();}
});

test('Al eliminar un lote se informa la baja parcial y se conserva el motivo del comprobante bloqueado',async()=>{
  const p=panel();
  try{
    const run=p.state.batchDeleteMutation;
    const result=await run.mutateAsync(ids);
    expect(result).toMatchObject({deletedCount:1,targetCompanyId:doc.companyId,failures:[{id:rejected.cfdiId}]});
    expect(p.warning.mock.calls[0]?.[0]).toContain('1 no pudieron eliminarse');
    await expect(run.mutateAsync([rejected.cfdiId])).rejects.toThrow(/cerrado/);
    expect(p.selected).toHaveBeenCalledTimes(1);
    await run.mutateAsync([doc.id]);
    expect(p.success.mock.calls[0]?.[0]).toContain('eliminados');
  }finally{p.restore();}
});

test('Las confirmaciones del SAT distinguen cancelados con póliza, timeout total y resultados parciales',async()=>{
  const p=panel();
  // El adaptador añade fallos parciales a la respuesta común de SAT.
  const partial={failedCount:1};
  const base={checkedCount:1,updatedCount:1,cancelledWithPolizaCount:0,items:[]};
  const alert={cfdiId:doc.id,uuid:doc.uuid,statusSat:'CANCELADO' as const,hadPoliza:true,cancelledWithPoliza:true,
    validacionEfos:'NO_VERIFICADO'};
  try{
    p.verify.mockResolvedValueOnce({...base,cancelledWithPolizaCount:1,items:[alert],...partial});
    await p.state.verifySatBatchMutation.mutateAsync(ids);
    expect(p.verify).toHaveBeenCalledWith(doc.companyId,ids);
    expect((p.error.mock.calls[0]?.[1] as { description?: string } | undefined)?.description).toContain('cancelados aún tienen póliza');
    p.verify.mockResolvedValueOnce({...base,checkedCount:0,updatedCount:0,...partial});
    await p.state.verifySatBatchMutation.mutateAsync(ids);
    expect(p.error.mock.calls[1]?.[0]).toContain('ningún CFDI');
    p.verify.mockResolvedValueOnce({...base,...partial});
    await p.state.verifySatBatchMutation.mutateAsync(ids);
    expect(p.warning.mock.calls[0]?.[0]).toContain('parcial');
    p.verify.mockResolvedValueOnce(base);
    await p.state.verifySatBatchMutation.mutateAsync(ids);
    expect(p.success.mock.calls[0]?.[0]).toContain('completada');
    const cancelled = {estadoSat:'CANCELADO',validacionEfos:'NO_VERIFICADO_TIMEOUT_SAT',uuid:doc.uuid,
      cancelledWithPoliza:true,codigoEstatus:'S',estatusCancelacion:'Cancelado',esCancelable:'No',soapEnvelopeXml:''} as const;
    p.verifyOne.mockResolvedValueOnce({...cancelled,modoConsulta:'OFFLINE_UNVERIFIED'});
    await p.state.verifySatMutation.mutateAsync(doc.id);
    expect(p.warning.mock.calls.at(-1)?.[0]).toBe('Sin verificar');
    p.verifyOne.mockResolvedValueOnce({...cancelled,modoConsulta:'SAT_LIVE'});
    await p.state.verifySatMutation.mutateAsync(doc.id);
    expect(p.error.mock.calls.at(-1)?.[0]).toBe('Comprobante cancelado con póliza');
    expect(p.info).not.toHaveBeenCalled();
    p.verifyOne.mockResolvedValueOnce({estadoSat:'VIGENTE',validacionEfos:'200_LIMPIO',uuid:doc.uuid,modoConsulta:'SAT_LIVE',
      codigoEstatus:'S',estatusCancelacion:'Ninguno',esCancelable:'Sí',soapEnvelopeXml:''});
    await p.state.verifySatMutation.mutateAsync(doc.id);
    expect((p.info.mock.calls[0]?.[1] as { description?: string } | undefined)?.description).toContain('VIGENTE');
  }finally{p.restore();}
});
