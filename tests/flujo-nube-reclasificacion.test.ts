import {expect,spyOn,test} from 'bun:test';
import * as cloud from '../src/lib/supabase';
import {supabasePolizasReclassify} from '../src/lib/supabase/supabase-polizas-reclassify';
import {deleteBusinessSegmentInCloud,resolveClientDespachoNameWithClient} from '../src/lib/supabase/supabase-segments-templates-helpers';
import {withLocalQueries} from './supabase-lecturas-locales';

const companyId='empresa-prueba';
const entry={companyId,fromAccountId:'origen',toAccountId:'destino',ejercicio:2026,periodFrom:2,periodTo:3};
const accounts=[
  {id:'origen',name:'Cargos',code:'601.01',is_affectable:true,currency:'MXN'},
  {id:'destino',name:'Comisiones',code:'601.02',is_affectable:true,currency:'MXN'}
];
const missing=()=>Response.json({code:'PGRST202',message:'Could not find the function'},{status:404});

test('El respaldo de reclasificación comprueba el candado del banco fuera del periodo seleccionado',async()=>{
  const writes:string[]=[];
  const scope:unknown[]=[];
  await withLocalQueries((url,init)=>{
    if(url.pathname.includes('/rpc/'))return missing();
    if(init?.method!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/accounts'))return Response.json(accounts);
    if(url.pathname.endsWith('/poliza_movements'))return Response.json([
      {id:'mov',poliza_id:'p',polizas:{periodo:2,origin:'MANUAL'}}
    ]);
    if(url.pathname.endsWith('/bank_statement_matches'))return Response.json([{bank_line_id:'extracto'}]);
    if(url.pathname.endsWith('/bank_statement_lines')&&url.searchParams.has('id')){
      scope.push(Object.fromEntries(url.searchParams));
      return Response.json([{ejercicio:2025,periodo:12}]);
    }
    if(url.searchParams.get('periodo')==='eq.12')return Response.json([{is_locked:true}]);
    return Response.json([]);
  },async()=>{
    await expect(supabasePolizasReclassify.reclassifyAccountMovements(entry)).rejects.toThrow('CERRADO');
    expect(scope).toMatchObject([{id:'in.(extracto)',company_id:'eq.'+companyId}]);
    expect(writes).toHaveLength(0);
  });
});

test('Si el segundo lote de reclasificación falla, el primero recupera la cuenta y el cierre anual no se modifica',async()=>{
  const changes:Array<{ids:string|null,account:string}>=[];
  const rows=Array.from({length:101},(_,index)=>({id:'mov-'+index,poliza_id:'poliza',polizas:{periodo:2,origin:'MANUAL'}}));
  rows.push({id:'cierre',poliza_id:'anual',polizas:{periodo:2,origin:'CIERRE_ANUAL'}});
  await withLocalQueries((url,init)=>{
    if(url.pathname.includes('/rpc/'))return missing();
    if(url.pathname.endsWith('/accounts'))return Response.json(accounts);
    if(init?.method==='PATCH'){
      changes.push({ids:url.searchParams.get('id'),account:JSON.parse(String(init.body)).account_id});
      if(changes.length===2)return Response.json({message:'Conflicto de escritura'},{status:409});
      return new Response(null,{status:204});
    }
    if(url.pathname.endsWith('/poliza_movements'))return Response.json(rows);
    return Response.json([]);
  },async()=>{
    await expect(supabasePolizasReclassify.reclassifyAccountMovements(entry)).rejects.toThrow('Conflicto de escritura');
    expect(changes.map(c=>c.account)).toEqual(['destino','destino','origen']);
    expect(changes[0]?.ids).toBe('in.('+rows.slice(0,100).map(row=>row.id).join(',')+')');
    expect(changes[1]?.ids).toBe('in.(mov-100)');
    expect(changes[2]?.ids).toBe(changes[0]?.ids);
  });
});

test('La baja de un segmento no intenta operaciones directas tras una denegación de permisos',async()=>{
  const paths:string[]=[];
  await withLocalQueries(url=>{
    paths.push(url.pathname);
    return Response.json({message:'Permiso denegado'},{status:403});
  },async()=>{
    await expect(deleteBusinessSegmentInCloud('transporte',companyId)).rejects.toThrow('Permiso denegado');
    expect(paths).toEqual(['/rest/v1/rpc/delete_business_segment_atomic']);
  });
});

test('Si falta el RPC de segmentos solo se limpian movimientos de la empresa seleccionada',async()=>{
  const requests:unknown[]=[];
  await withLocalQueries((url,init)=>{
    if(url.pathname.includes('/rpc/'))return missing();
    requests.push({method:init?.method,filters:Object.fromEntries(url.searchParams),
      body:init?.body?JSON.parse(String(init.body)):null});
    return init?.method==='GET'?Response.json([{id:'m1'},{id:'m2'}]):new Response(null,{status:204});
  },async()=>{
    await deleteBusinessSegmentInCloud('transporte',companyId);
    expect(requests).toMatchObject([
      {method:'GET',filters:{business_segment_id:'eq.transporte','polizas.company_id':'eq.'+companyId}},
      {method:'PATCH',filters:{id:'in.(m1,m2)'},body:{business_segment_id:null}},
      {method:'DELETE',filters:{id:'eq.transporte',company_id:'eq.'+companyId}}
    ]);
  });
});

test('La identificación del despacho respeta el alcance por empresa y solo usa su organización si falta la marca',async()=>{
  const backend=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const scopes:unknown[]=[];
  let brand='';
  try{
    await withLocalQueries(url=>{
      if(url.pathname.includes('/rpc/'))return missing();
      scopes.push(Object.fromEntries(url.searchParams));
      if(url.pathname.endsWith('/organizations'))return Response.json([{name:' Organización propia '}]);
      return Response.json([{firm_name:brand}]);
    },async()=>{
      const company={id:companyId,organizationId:'org-1'};
      expect(await resolveClientDespachoNameWithClient(company)).toBe('Organización propia');
      brand=' Marca propia ';
      expect(await resolveClientDespachoNameWithClient(company)).toBe('Marca propia');
      expect(scopes).toMatchObject([
        {scope_key:'eq.comp_'+companyId,company_id:'eq.'+companyId},
        {id:'eq.org-1'},{scope_key:'eq.comp_'+companyId,company_id:'eq.'+companyId}
      ]);
    });
  }finally{backend.mockRestore();}
});
