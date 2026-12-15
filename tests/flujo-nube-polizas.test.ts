import {expect,test} from 'bun:test';
import {cleanupDeletedPolizaLinks,reconcileRemovedPolizaCfdiLinks} from '../src/lib/supabase/supabase-polizas-cfdi-helpers';
import {revertSupabaseAssetLinksForDeletedPoliza} from '../src/lib/supabase/supabase-polizas-asset-links';
import {supabaseClosingAndVerification as closing} from '../src/lib/supabase/supabase-closing-verification';
import {withLocalQueries} from './supabase-lecturas-locales';

const companyId='empresa-prueba';
const polizaId='poliza-1';

test('Al retirar la póliza los UUID compartidos conservan su otra referencia y solo se liberan los únicos',async()=>{
  const patches:unknown[]=[];
  const lookups:unknown[]=[];
  await withLocalQueries((url,init)=>{
    const filters=Object.fromEntries(url.searchParams);
    if(init?.method==='PATCH'){
      patches.push({filters,body:JSON.parse(String(init.body))});
      return Response.json([]);
    }
    if(init?.method==='DELETE')return new Response(null,{status:204});
    if(url.pathname.endsWith('/cfdi_documents'))return Response.json([' a ','A','B','C'].map(uuid=>({uuid})));
    if(url.pathname.endsWith('/poliza_movements'))return Response.json([{id:'mov1'},{id:'mov2'}]);
    lookups.push(filters);
    if(url.pathname.endsWith('/poliza_cfdis'))return Response.json([{cfdi_uuid:'A',poliza_id:'enlace'}]);
    return Response.json([{cfdi_uuid:'A',id:'anterior'},{cfdi_uuid:'B',id:'cabecera'}]);
  },async()=>{
    expect(await cleanupDeletedPolizaLinks(companyId,polizaId)).toEqual(['mov1','mov2']);
    expect(lookups).toMatchObject([
      {company_id:'eq.'+companyId,poliza_id:'neq.'+polizaId,cfdi_uuid:'in.(A,B,C)'},
      {company_id:'eq.'+companyId,id:'neq.'+polizaId,cfdi_uuid:'in.(A,B,C)'}
    ]);
    expect(patches).toEqual(['enlace','cabecera',null].map((id,i)=>({
      filters:{company_id:'eq.'+companyId,poliza_id:'eq.'+polizaId,uuid:'in.('+'ABC'[i]+')'},
      body:{poliza_id:id}
    })));
  });
});

test('No se desliga el XML si falla la consulta de pólizas restantes',async()=>{
  const calls:string[]=[];
  await withLocalQueries((url,init)=>{
    calls.push(init?.method??'');
    if(url.pathname.endsWith('/polizas'))return Response.json({message:'Sin acceso'},{status:403});
    return Response.json([]);
  },async()=>{
    await expect(reconcileRemovedPolizaCfdiLinks(companyId,polizaId,['DOC'])).rejects.toThrow('Sin acceso');
    expect(calls).toEqual(['GET','GET']);
  });
});

test('La reversión de depreciación descuenta los meses contabilizados, respeta bajas y libera el inventario del mismo origen',async()=>{
  const changes:unknown[]=[];
  const scopes:string[]=[];
  await withLocalQueries((url,init)=>{
    scopes.push(url.searchParams.get('company_id')??'');
    if(init?.method==='DELETE')return Response.json(['A','A','B','C'].map(asset_id=>({asset_id})));
    if(init?.method==='PATCH'){
      changes.push({id:url.searchParams.get('id')??url.searchParams.get('poliza_id'),values:JSON.parse(String(init.body))});
      return Response.json([]);
    }
    if(url.searchParams.has('baja_poliza_id'))return Response.json([
      {id:'D',meses_depreciados_previos:40,tasa_anual_pct:30},{id:'E',meses_depreciados_previos:4,tasa_anual_pct:30}
    ]);
    return Response.json([
      {id:'A',estatus:'TOTALMENTE_DEPRECIADO',meses_depreciados_previos:40},
      {id:'B',estatus:'ACTIVO',meses_depreciados_previos:0},
      {id:'C',estatus:'BAJA',meses_depreciados_previos:8}
    ]);
  },async()=>{
    await revertSupabaseAssetLinksForDeletedPoliza({companyId,polizaId,concepto:'Depreciación',origin:null,referencias:[]});
    expect(scopes.every(scope=>scope==='eq.'+companyId)).toBe(true);
    expect(changes).toEqual([
      {id:'eq.A',values:{meses_depreciados_previos:38,estatus:'ACTIVO'}},
      {id:'eq.B',values:{meses_depreciados_previos:0,estatus:'ACTIVO'}},
      {id:'eq.D',values:{baja_poliza_id:null,estatus:'TOTALMENTE_DEPRECIADO',fecha_baja:null,precio_venta:null}},
      {id:'eq.E',values:{baja_poliza_id:null,estatus:'ACTIVO',fecha_baja:null,precio_venta:null}},
      {id:'eq.'+polizaId,values:{poliza_id:null}}
    ]);
  });
});

test('La consulta individual omite comprobantes extranjeros y no confunde un SAT sin respuesta con validación real',async()=>{
  const row={id:'pago',company_id:companyId,uuid:'UUID-PAGO',poliza_id:polizaId,status_sat:'CANCELADO',
    tipo_comprobante:'P',total:380,emisor_rfc:'AAA010101AAA',receptor_rfc:'BBB010101BBB'};
  const calls:unknown[]=[];
  await withLocalQueries((url,init)=>{
    if(url.pathname.endsWith('/cfdi_documents')){
      return Response.json(url.searchParams.get('id')==='eq.exterior'?{...row,uuid:'EXT-0001',is_foreign_no_cfdi:true}:row);
    }
    calls.push(JSON.parse(String(init?.body)));
    if(calls.length===1)return Response.json({ok:true,results:[{ok:false,error:'Timeout',uuid:row.uuid}]});
    if(calls.length===2)return Response.json({ok:true,results:[{ok:true,statusSat:'CANCELADO',validacionEfos:'100'}]});
    return Response.json({error:'No se pudo consultar el SAT'},{status:503});
  },async()=>{
    const foreign=await closing.verifyCfdiSatStatus('exterior');
    expect(foreign).toMatchObject({modoConsulta:'OFFLINE_UNVERIFIED',uuid:'EXT-0001'});
    expect(calls).toHaveLength(0);
    const unavailable=await closing.verifyCfdiSatStatus('pago');
    expect(unavailable).toMatchObject({modoConsulta:'OFFLINE_UNVERIFIED',estadoSat:'CANCELADO',
      cancelledWithPoliza:true,validacionEfos:'NO_VERIFICADO_TIMEOUT_SAT'});
    expect(calls[0]).toMatchObject({action:'VERIFY_BATCH',companyId,items:[{cfdiId:'pago',total:0}]});
    const confirmed=await closing.verifyCfdiSatStatus('pago');
    expect(confirmed).toMatchObject({modoConsulta:'SAT_LIVE',cancelledWithPoliza:true,
      validacionEfos:'100_PRESUNTO_O_DEFINITIVO_69B'});
    await expect(closing.verifyCfdiSatStatus('pago')).rejects.toThrow('No se pudo consultar el SAT');
  });
});
