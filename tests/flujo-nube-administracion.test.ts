import {expect,spyOn,test} from 'bun:test';
import { invokeAdminEdge } from '../src/lib/supabase/supabase-edge-helper';
import { supabaseWorkspaceMembers as members } from '../src/lib/supabase/supabase-workspace-members';
import {getRequiredSupabase} from '../src/lib/supabase';
import {supabaseAdminEnterpriseApi as enterprise} from '../src/lib/supabase/supabase-admin-enterprise';
import {supabaseAdminOpsApi as ops} from '../src/lib/supabase/supabase-admin-ops';
import {withLocalQueries} from './supabase-lecturas-locales';

const workspaceId='despacho-prueba';
const admin={id:'socio',email:'administrador@example.invalid',created_at:'2026-01-01',
  aud:'authenticated',app_metadata:{},user_metadata:{}};
const limits={planTier:'PRO' as const,maxCompanies:35,maxCfdisPerMonth:20000,maxStorageMb:400};
test('Los rechazos de Edge no se convierten en escrituras directas de cuentas, roles o cuotas',async()=>{
  const paths:string[]=[];
  await withLocalQueries(url=>{
    paths.push(url.pathname);
    return Response.json({error:'FORBIDDEN'},{status:403});
  },async()=>{
    await expect(enterprise.upsertWorkspaceQuota(workspaceId,limits)).rejects.toThrow('FORBIDDEN');
    await expect(enterprise.setAdminUserRole('usuario','SUPPORT_READONLY')).rejects.toThrow('FORBIDDEN');
    await expect(ops.setAdminUserStatus('usuario',{status:'SUSPENDIDO'})).rejects.toThrow('FORBIDDEN');
    await expect(ops.clearBroadcast()).rejects.toThrow('FORBIDDEN');
    expect(paths).toEqual(Array(4).fill('/functions/v1/admin-ops'));
  });
});

test('El respaldo administrativo impide degradarse y suspender al superadmin, y detecta filas no actualizadas',async()=>{
  const auth=spyOn(getRequiredSupabase().auth,'getUser').mockResolvedValue({data:{user:admin},error:null});
  const targets:string[]=[];
  try{
    await withLocalQueries((url,init)=>{
      if(url.pathname.includes('/functions/'))return Response.json({error:'No disponible'},{status:503});
      if(init?.method==='PATCH')targets.push(url.searchParams.get('id')??'');
      return Response.json(init?.method==='GET'?[{email:admin.email,platform_role:'SUPERADMIN',is_superadmin:true}]:[]);
    },async()=>{
      await expect(enterprise.setAdminUserRole(admin.id,'NONE')).rejects.toThrow('tu propio rol');
      await expect(ops.setAdminUserStatus(admin.id,{status:'SUSPENDIDO'})).rejects.toThrow('SuperAdmin');
      await expect(ops.setAdminUserStatus('ausente',{status:'ACTIVO'})).rejects.toThrow('No fue posible actualizar');
      expect(targets).toEqual(['eq.ausente']);
    });
  }finally{auth.mockRestore();}
});

test('El comunicado requiere sesión vigente y no muestra anuncios futuros o expirados',async()=>{
  const session={access_token:'mock',refresh_token:'mock',expires_in:300,token_type:'bearer' as const,user:admin};
  const auth=spyOn(getRequiredSupabase().auth,'getSession').mockResolvedValue({data:{session},error:null});
  const broadcast={title:'Aviso',id:'aviso',active:true,type:'warning',created_at:'2026-01-01'};
  const samples=[{...broadcast,starts_at:'2999-01-01'},{...broadcast,expires_at:'2001-01-01'},broadcast];
  let reads=0;
  try{
    await withLocalQueries(()=>{
      reads++;
      return Response.json([samples.shift()]);
    },async()=>{
      auth.mockResolvedValueOnce({data:{session:null},error:null});
      auth.mockResolvedValueOnce({data:{session:{...session,expires_at:1}},error:null});
      expect(await ops.getActiveBroadcast()).toBeNull();
      expect(await ops.getActiveBroadcast()).toBeNull();
      expect(reads).toBe(0);
      expect(await ops.getActiveBroadcast()).toBeNull();
      expect(await ops.getActiveBroadcast()).toBeNull();
      expect(await ops.getActiveBroadcast()).toMatchObject({id:'aviso',title:'Aviso',type:'warning',active:true});
      expect(reads).toBe(3);
    });
  }finally{auth.mockRestore();}
});

test('Las alertas se filtran por estado y la bitácora conserva el destino de cada intervención',async()=>{
  const filters:URLSearchParams[]=[];
  const actions:unknown[]=[];
  await withLocalQueries((url,init)=>{
    if(url.pathname.includes('/functions/')){
      const body=JSON.parse(String(init?.body));
      actions.push(body);
      return Response.json({ok:true,alert:{id:'alerta-1',status:body.status},
        scannedAtIso:'2026-01-01',alertsCreated:2,openAlertsCount:3});
    }
    filters.push(url.searchParams);
    if(url.pathname.endsWith('/platform_alerts'))return Response.json([{
      id:'alerta-1',status:'open',code:'SAT',target_id:'empresa',detected_at:'2026-01-01'
    }]);
    return Response.json([{id:'evento',actor_user_id:admin.id,action:'REVIEW',target_type:'company',target_id:'empresa'}]);
  },async()=>{
    expect(await enterprise.runAdminHealthScan()).toMatchObject({alertsCreated:2,openAlertsCount:3});
    expect((await enterprise.getAdminPlatformAlerts('open'))[0]).toMatchObject({id:'alerta-1',targetId:'empresa'});
    expect((await enterprise.updateAdminPlatformAlertStatus('alerta-1','resolved')).status).toBe('resolved');
    await ops.recordAdminAuditLog({action:'REVIEW',targetType:'company',targetId:'empresa'});
    expect((await ops.getAdminAuditLogs(15))[0]).toMatchObject({actorUserId:admin.id,targetId:'empresa',action:'REVIEW'});
    expect(filters[0]?.get('status')).toBe('eq.open');
    expect(filters[1]?.get('limit')).toBe('15');
    expect(actions[1]).toMatchObject({action:'RESOLVE_PLATFORM_ALERT',alertId:'alerta-1',status:'resolved'});
    expect(actions[2]).toMatchObject({action:'RECORD_AUDIT',auditAction:'REVIEW',targetId:'empresa'});
  });
});

test('Sólo administración permite respaldo por indisponibilidad. Los errores de negocio siempre se propagan', async () => {
  const paths: string[] = [];
  let status = 200;
  await withLocalQueries(url => {
    paths.push(url.pathname);
    return Response.json({ ok: false, error: 'Respuesta de prueba' }, { status });
  }, async () => {
    for (status of [200, 403, 404, 500, 502, 503, 504]) {
      const adminCall = invokeAdminEdge('admin-ops', { action: 'CLEAR_BROADCAST' });
      if ([404, 502, 503].includes(status)) {
        expect(await adminCall).toEqual({ data: null, unavailable: true });
      } else {
        await expect(adminCall).rejects.toThrow('Respuesta de prueba');
      }
      await expect(members.acceptPendingInvites()).rejects.toThrow('Respuesta de prueba');
    }
  });
  expect(paths).toEqual(Array(7).fill(['/functions/v1/admin-ops', '/functions/v1/workspace-invites']).flat());
});
