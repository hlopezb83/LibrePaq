import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import { deleteCloudCfdi } from '../src/lib/supabase/supabase-cfdi';

const doc={company_id:'comp-1',fecha:'2025-08-30',fecha_pago:'2025-10-02',tipo_comprobante:'P',poliza_id:null};

type Scenario = 'ausente'|'lectura'|'borrado'|'poliza'|'cerrado'|'errorBaja'|'cambio'|'sinFila'|'factura'|'historico';
async function check(scenario:Scenario){
  const deletes:URL[]=[];
  const periods:URL[]=[];
  const app=Bun.serve({
    hostname:'127.0.0.1',port:0,
    fetch(req){
      const url=new URL(req.url);
      if(url.pathname==='/rest/v1/period_locks'){
        periods.push(url);
        return Response.json([{is_locked:scenario==='cerrado' ||
          (scenario==='historico' && url.searchParams.get('periodo')==='eq.1')}]);
      }
      if(url.pathname!=='/rest/v1/cfdi_documents')return new Response(null,{status:404});
      if(req.method==='DELETE'){
        deletes.push(url);
        if(scenario==='errorBaja')return Response.json({message:'Sin confirmación de escritura'},{status:409});
        const id=scenario==='cambio'?'otro':'cf1';
        const row=scenario==='sinFila'?[]:[{id}];
        return Response.json(row);
      }
      if(scenario==='lectura')return Response.json({message:'Lectura interrumpida'},{status:400});
      if(scenario==='ausente')return Response.json([]);
      if(scenario==='historico')return Response.json([{
        ...doc, fecha:'2026-02-08',fecha_pago:null,
        xml_raw:url.searchParams.get('select')?.includes('xml_raw')
          ? '<pago20:Pago FechaPago="2026-01-31T12:00:00"/>' : undefined
      }]);
      if(scenario==='factura')return Response.json([{...doc,tipo_comprobante:'I',fecha_pago:null}]);
      return Response.json([{...doc,poliza_id:scenario==='poliza'?'p1':null}]);
    }
  });
  const db=createClient<Database>('http://127.0.0.1:'+app.port,'solo-laboratorio',{
    auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false},
  });
  try {
    const result=await deleteCloudCfdi(db,'cf1');
    return {deletes,periods,result,error:''};
  }catch(error){
    return {deletes,periods,result:null,error:error instanceof Error?error.message:String(error)};
  }finally{app.stop(true);}
}

test('Un pago de enero emitido en febrero respeta el cierre de enero aunque falte la fecha indexada', async () => {
  const response = await check('historico');
  expect(response.periods[0]?.searchParams.get('periodo')).toBe('eq.1');
  expect(response.deletes).toHaveLength(0);
  expect(response.error).toContain('CERRADO');
});

test('Una lectura fallida o sin resultados impide enviar una baja',async()=>{
  expect(await deleteCloudCfdi(null,'cf1')).toEqual({deleted:false});
  const failed=await check('lectura');
  expect(failed.deletes).toHaveLength(0);
  expect(failed.error).toContain('Lectura interrumpida');
  const missing=await check('ausente');
  expect(missing.deletes).toHaveLength(0);
  expect(missing.result).toEqual({deleted:false});
});

test('El candado toma la fecha del REP y bloquea bajas en periodos cerrados o con póliza',async()=>{
  const locked=await check('cerrado');
  expect(locked.periods[0]?.searchParams.get('periodo')).toBe('eq.10');
  expect(locked.error).toContain('CERRADO');
  expect(locked.deletes).toHaveLength(0);
  const posted=await check('poliza');
  expect(posted.error).toContain('póliza');
  expect(posted.deletes).toHaveLength(0);
});

test('Una respuesta vacía o con identidad distinta no confirma la baja',async()=>{
  for(const scenario of ['sinFila','cambio'] as const){
    const response=await check(scenario);
    expect(response.deletes).toHaveLength(1);
    expect(response.result).toEqual({deleted:false});
  }
  expect((await check('errorBaja')).error).toContain('Sin confirmación de escritura');
});

test('Confirma la fila del periodo leído y exige que siga sin póliza',async()=>{
  for(const scenario of ['borrado','factura'] as const){
    const {deletes,periods,result}=await check(scenario);
    expect(result).toEqual({deleted:true});
    expect(periods[0]?.searchParams.get('periodo')).toBe(scenario==='borrado'?'eq.10':'eq.8');
    const params=deletes[0]!.searchParams;
    expect(params.get('id')).toBe('eq.cf1');
    expect(params.get('company_id')).toBe('eq.comp-1');
    expect(params.get('poliza_id')).toBe('is.null');
    expect(params.get('fecha')).toBe('eq.2025-08-30');
    expect(params.get('fecha_pago')).toBe(scenario==='factura'?'is.null':'eq.2025-10-02');
    expect(params.get('select')).toBe('id');
  }
});
