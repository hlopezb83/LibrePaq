import {dispatchAdminOpsAction} from '../supabase/functions/admin-ops/handlers';
import {expect,spyOn,test} from 'bun:test';
import {getRequiredSupabase} from '../src/lib/supabase';
import {supabaseAdminEnterpriseApi as enterprise} from '../src/lib/supabase/supabase-admin-enterprise';
import {withLocalQueries} from './supabase-lecturas-locales';

const workspaceId='despacho-prueba';
const admin={id:'socio',email:'administrador@example.invalid',created_at:'2026-01-01',
  aud:'authenticated',app_metadata:{},user_metadata:{}};
const limits={planTier:'PRO' as const,maxCompanies:35,maxCfdisPerMonth:20000,maxStorageMb:400};
const quota={workspace_id:workspaceId,user_id:'usuario',plan_tier:'PRO',max_companies:35,
  max_cfdis_per_month:20000,max_storage_mb:400,updated_at:'2026-01-10'};

test('Solo una lectura de cuotas exitosa sin filas aplica el plan inicial',async()=>{
  const filters:string[]=[];
  const responses=[[],[quota],[{...quota,workspace_id:'otro'}],[quota,quota],[{...quota,max_companies:'XX'}]];
  await withLocalQueries(url=>{
    filters.push(url.searchParams.get('workspace_id')??'');
    const rows=responses.shift();
    return rows?Response.json(rows):Response.json({message:'Sin acceso'},{status:403});
  },async()=>{
    await expect(enterprise.getWorkspaceQuota(' ')).rejects.toThrow('cuota');
    expect((await enterprise.getWorkspaceQuota(workspaceId)).planTier).toBe('FREE');
    expect(await enterprise.getWorkspaceQuota(workspaceId)).toMatchObject({...limits,workspaceId,userId:'usuario'});
    for(let i=0;i<4;i++)await expect(enterprise.getWorkspaceQuota(workspaceId)).rejects.toThrow('cuota');
    expect(filters).toEqual(Array(6).fill('eq.'+workspaceId));
  });
});

test('Si Edge no está disponible, el cambio de cuota preserva al titular conocido y deja bitácora',async()=>{
  const auth=spyOn(getRequiredSupabase().auth,'getUser').mockResolvedValue({data:{user:admin},error:null});
  const writes:unknown[]=[];
  const filters:string[]=[];
  try{
    await withLocalQueries((url,init)=>{
      if(url.pathname.includes('/functions/'))return Response.json({error:'No disponible'},{status:503});
      if(init?.method==='GET'){
        filters.push(url.searchParams.get('workspace_id')??'');
        return Response.json([{user_id:'usuario'}]);
      }
      const row=JSON.parse(String(init?.body));
      writes.push(row);
      return Response.json(row);
    },async()=>{
      const saved=await enterprise.upsertWorkspaceQuota(workspaceId,limits);
      expect(saved).toMatchObject({workspaceId,userId:'usuario',updatedBy:admin.email,...limits});
      expect(filters).toEqual(['eq.'+workspaceId]);
      expect(writes).toMatchObject([
        {workspace_id:workspaceId,user_id:'usuario',max_companies:35},
        {actor_user_id:admin.id,target_id:workspaceId,action:'UPSERT_WORKSPACE_QUOTA'}
      ]);
    });
  }finally{auth.mockRestore();}
});

test('Si la consulta del titular falla, la cuota no se persiste ni se registra una falsa actualización',async()=>{
  const auth=spyOn(getRequiredSupabase().auth,'getUser').mockResolvedValue({data:{user:admin},error:null});
  const calls:string[]=[];
  try{
    await withLocalQueries((url,init)=>{
      calls.push(init?.method+' '+url.pathname);
      if(url.pathname.includes('/functions/'))return Response.json({error:'No disponible'},{status:503});
      if(init?.method==='GET')return Response.json({message:'Sin acceso'},{status:403});
      return Response.json(JSON.parse(String(init?.body)));
    },async()=>{
      await expect(enterprise.upsertWorkspaceQuota(workspaceId,limits)).rejects.toThrow(/titular/);
      expect(calls).toEqual(['POST /functions/v1/admin-ops','GET /rest/v1/workspace_quotas']);
      expect(auth).not.toHaveBeenCalled();
    });
  }finally{auth.mockRestore();}
});

test('Un titular explícito o null omite la búsqueda y conserva la intención de la actualización',async()=>{
  const auth=spyOn(getRequiredSupabase().auth,'getUser').mockResolvedValue({data:{user:admin},error:null});
  const changes:unknown[]=[];
  try{
    await withLocalQueries((url,init)=>{
      if(url.pathname.includes('/functions/'))return Response.json({error:'No disponible'},{status:503});
      if(init?.method==='GET'){changes.push('lectura inesperada');return Response.json([]);}
      const row=JSON.parse(String(init?.body));
      if(url.pathname.endsWith('/workspace_quotas'))changes.push([init?.method,row.workspace_id,row.user_id]);
      return Response.json(row);
    },async()=>{
      for(const userId of ['nuevo-titular',null]){
        const saved=await enterprise.upsertWorkspaceQuota(workspaceId,{...limits,userId});
        expect(saved.userId).toBe(userId);
      }
      expect(changes).toEqual([['POST',workspaceId,'nuevo-titular'],['POST',workspaceId,null]]);
    });
  }finally{auth.mockRestore();}
});

test('Una consulta exitosa sin cuota anterior permite crear el registro sin titular',async()=>{
  const auth=spyOn(getRequiredSupabase().auth,'getUser').mockResolvedValue({data:{user:admin},error:null});
  try{
    await withLocalQueries((url,init)=>{
      if(url.pathname.includes('/functions/'))return Response.json({error:'No disponible'},{status:503});
      if(init?.method==='GET')return Response.json([]);
      return Response.json(JSON.parse(String(init?.body)));
    },async()=>{
      expect(await enterprise.upsertWorkspaceQuota(workspaceId,limits)).toMatchObject({workspaceId,userId:null,...limits});
    });
  }finally{auth.mockRestore();}
});

test('Edge devuelve un error sin mutar ni auditar si no puede consultar al titular',async()=>{
  const calls:string[]=[];
  await withLocalQueries((url,init)=>{
    calls.push(init?.method+' '+url.pathname);
    if(init?.method==='GET')return Response.json({message:'detalle privado'},{status:403});
    return Response.json(JSON.parse(String(init?.body)));
  },async()=>{
    const response=await dispatchAdminOpsAction('UPSERT_WORKSPACE_QUOTA',getRequiredSupabase(),
      {userId:admin.id,email:admin.email,role:'BILLING_OPS'},{...limits,workspaceId},{});
    expect(response.status).toBe(500);
    const message=await response.text();
    expect(message).toContain('titular');
    expect(message).not.toContain('detalle privado');
    expect(calls).toEqual(['GET /rest/v1/workspace_quotas']);
  });
});

test('Edge preserva el titular omitido y permite asignar o retirar explícitamente el vínculo',async()=>{
  const changes:unknown[]=[];
  const reads:string[]=[];
  await withLocalQueries((url,init)=>{
    if(init?.method==='GET'){
      reads.push(url.searchParams.get('workspace_id')??'');
      return Response.json([{user_id:'original'}]);
    }
    const row=JSON.parse(String(init?.body));
    if(url.pathname.endsWith('/workspace_quotas'))changes.push(row.user_id);
    return Response.json(row);
  },async()=>{
    for(const userId of [undefined,null,'nuevo']){
      const body=JSON.parse(JSON.stringify({...limits,workspaceId,userId}));
      const response=await dispatchAdminOpsAction('UPSERT_WORKSPACE_QUOTA',getRequiredSupabase(),
        {userId:admin.id,email:admin.email,role:'SUPERADMIN'},body,{});
      expect(response.status).toBe(200);
    }
    expect(reads).toEqual(['eq.'+workspaceId]);
    expect(changes).toEqual(['original',null,'nuevo']);
  });
});
