import { expect, test } from 'bun:test';
import { supabaseCfdi as vault } from '../src/lib/supabase/supabase-cfdi';
import { supabaseCxcSat as sat } from '../src/lib/supabase/supabase-cxc-sat';
import { withLocalQueries } from './supabase-lecturas-locales';

import {companyId,invoice,other,rfc,stamp} from './boveda-empresa-xml';

test('La bóveda separa emisión, recepción, duplicados y periodo cerrado sin mezclar empresas',async()=>{
  const requests:URL[]=[];
  const inserted:unknown[]=[];
  await withLocalQueries((url,init)=>{
    requests.push(url);
    if(url.pathname.endsWith('/companies'))return Response.json([{rfc}]);
    if(url.pathname.endsWith('/period_locks'))return Response.json([{ejercicio:2026,periodo:7}]);
    if(init?.method==='POST'){
      const rows=JSON.parse(String(init.body));
      inserted.push(...rows);
      // Otra sesión acaba de insertar el último UUID.
      return Response.json(rows.slice(0,-1));
    }
    return Response.json([{uuid:stamp(3)}]);
  },async()=>{
    const result=await vault.batchUploadCfdiXmls(companyId,[
      invoice(1),invoice(1),invoice(2,other,rfc),invoice(3),invoice(4,rfc,other,'07'),
      invoice(5,'CCC010101CCC',other),'<incompleto>',invoice(6)
    ]);
    expect(result).toMatchObject({skippedDuplicates:3,skippedLocked:1,rejectedForeign:1});
    expect(result.rejectedErrors).toHaveLength(2);
    expect(result.uploaded.map(row=>[row.uuid,row.companyId,row.direction,row.total])).toEqual([
      [stamp(1),companyId,'EMITIDO',100],[stamp(2),companyId,'RECIBIDO',100]
    ]);
    expect(inserted).toMatchObject([1,2,6].map(n=>({company_id:companyId,uuid:stamp(n)})));
    expect(requests[0]?.searchParams.get('id')).toBe('eq.'+companyId);
    expect(requests.slice(1,3).every(u=>u.searchParams.get('company_id')==='eq.'+companyId)).toBe(true);
    expect(requests.at(-1)?.searchParams.get('on_conflict')).toBe('company_id,uuid');
  });
});

test('Si falla la consulta de duplicados o de candados no se intenta cargar el lote',async()=>{
  for(const table of ['cfdi_documents','period_locks']){
    const methods:string[]=[];
    await withLocalQueries((url,init)=>{
      methods.push(init?.method??'');
      if(url.pathname.endsWith('/companies'))return Response.json([{rfc}]);
      if(url.pathname.endsWith('/'+table))return Response.json({message:'Lectura denegada'},{status:403});
      return Response.json([]);
    },async()=>{
      await expect(vault.batchUploadCfdiXmls(companyId,[invoice(1)])).rejects.toThrow('Lectura denegada');
      expect(methods.every(call=>call==='GET')).toBe(true);
    });
  }
});

test('La verificación del SAT reporta cancelados con póliza, periodos cerrados y errores parciales',async()=>{
  const calls:unknown[]=[];
  await withLocalQueries((url,init)=>{
    if(url.pathname.endsWith('/cfdi_documents')){
      calls.push(Object.fromEntries(url.searchParams));
      return Response.json([
        {id:'a',uuid:stamp(1),poliza_id:'p-1',status_sat:'VIGENTE'},{id:'b',uuid:stamp(2),poliza_id:null,status_sat:'VIGENTE'},
        {id:'c',uuid:stamp(3),poliza_id:null,status_sat:'VIGENTE'},{id:'d',uuid:stamp(4),poliza_id:null,status_sat:null}
      ]);
    }
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({ok:true,results:[
      {cfdiId:'a',uuid:stamp(1),ok:true,codigoEstatus:'S - OK',evidenceSaved:true,statusSat:'CANCELADO',updated:true},
      {cfdiId:'b',uuid:stamp(2),ok:true,codigoEstatus:'S - OK',evidenceSaved:true,statusSat:'VIGENTE',periodLocked:true,updated:false,validacionEfos:'SIN_RIESGO'},
      {cfdiId:'c',uuid:stamp(3),ok:false,error:'Servicio no disponible'},
      {cfdiId:'d',uuid:stamp(4),ok:false}
    ]});
  },async()=>{
    const result=await sat.verifyCfdisSatBatch(companyId,['a',' a ','b','c','d','ajeno','']);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({company_id:'eq.'+companyId,id:'in.(a,b,c,d,ajeno)'});
    expect(calls[1]).toEqual({action:'VERIFY_BATCH',companyId,items:['a','b','c','d'].map(cfdiId=>({cfdiId}))});
    expect(result).toMatchObject({updatedCount:1,cancelledWithPolizaCount:1,periodLockedCount:1,checkedCount:2,failedCount:3});
    expect(result.errors?.map(item=>item.cfdiId)).toEqual(['ajeno','c','d']);
    expect(result.items).toMatchObject([
      {cfdiId:'a',hadPoliza:true,cancelledWithPoliza:true,statusSat:'CANCELADO'},
      {cfdiId:'b',validacionEfos:'SIN_RIESGO'}
    ]);
  });
});

test('Los lotes grandes consultan de 100 en 100 y solo envían grupos de 50 al verificador',async()=>{
  const rows=Array.from({length:101},(_,index)=>({id:'doc'+index,uuid:'uuid-doc'+index,status_sat:'VIGENTE',poliza_id:null}));
  const batchSizes:number[]=[];
  let reads=0;
  await withLocalQueries((url,init)=>{
    if(url.pathname.endsWith('/cfdi_documents')){
      const offset=100*reads++;
      return Response.json(rows.slice(offset,offset+100));
    }
    const body=JSON.parse(String(init?.body));
    batchSizes.push(body.items.length);
    return Response.json({ok:true,results:body.items.map((item:{cfdiId:string})=>({...item,uuid:'uuid-'+item.cfdiId,ok:true,codigoEstatus:'S - OK',evidenceSaved:true,statusSat:'VIGENTE'}))});
  },async()=>{
    expect((await sat.verifyCfdisSatBatch(companyId,['','   '])).items).toEqual([]);
    expect(reads).toBe(0);
    const result=await sat.verifyCfdisSatBatch(companyId,rows.map(row=>row.id));
    expect(reads).toBe(2);
    expect(batchSizes).toEqual([50,50,1]);
    expect(result.items.map(item=>item.cfdiId)).toEqual(rows.map(row=>row.id));
  });
});

test('Una lectura ajena sin CFDI no sale a verificación y un error de Edge conserva el motivo',async()=>{
  let calls=0;
  await withLocalQueries(url=>{
    if(url.pathname.endsWith('/cfdi_documents')){
      return Response.json(url.searchParams.get('company_id')==='eq.'+companyId?[{id:'a'}]:[]);
    }
    return Response.json({ok:false,error:'No se pudo verificar'},{status:++calls===1?200:403});
  },async()=>{
    expect((await sat.verifyCfdisSatBatch('otra',['a'])).checkedCount).toBe(0);
    expect(calls).toBe(0);
    for(let i=0;i<2;i++)await expect(sat.verifyCfdisSatBatch(companyId,['a'])).rejects.toThrow('No se pudo verificar');
  });
});
