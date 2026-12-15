import { expect, spyOn, test } from 'bun:test';
import { supabaseAccountingRules as rules } from '../src/lib/supabase/supabase-accounting-rules';
import { supabaseWorkspaceMembers as members } from '../src/lib/supabase/supabase-workspace-members';
import { getRequiredSupabase } from '../src/lib/supabase';
import { withLocalQueries } from './supabase-lecturas-locales';

const companyId='empresa-prueba';
const workspaceId='despacho-prueba';
const memberId='miembro-1';
const input={companyId,matchRfc:' aaa010101aaa ',operationAccountCode:' 602.01 ',deductiblePct:0,priority:6.8};
const actor={id:'usuario-prueba',email:'auxiliar@example.invalid',created_at:'2026-01-01',app_metadata:{},user_metadata:{},aud:'authenticated'};

test('Una regla se reutiliza dentro de la empresa y dirección, conserva deducción 0 y registra al actor',async()=>{
  const auth=spyOn(getRequiredSupabase().auth,'getUser').mockResolvedValue({data:{user:actor},error:null});
  const filters:URLSearchParams[]=[];
  const audit:unknown[]=[];
  const record={id:'rule-1',company_id:companyId,match_rfc:'AAA010101AAA',direction:'RECIBIDO',
    operation_account_code:'602.01',deductible_pct:0,priority:7};
  try{
    await withLocalQueries((url,init)=>{
      if(url.pathname.endsWith('/company_audit_logs')){
        audit.push(JSON.parse(String(init?.body)));
        return new Response(null,{status:201});
      }
      filters.push(url.searchParams);
      if(init?.method==='POST')return Response.json(JSON.parse(String(init.body)));
      if(init?.method==='DELETE')return new Response(null,{status:204});
      return Response.json([record]);
    },async()=>{
      const list=await rules.listAccountingRules(companyId);
      expect(list).toMatchObject([{id:record.id,deductiblePct:0,operationAccountCode:'602.01'}]);
      const saved=await rules.upsertAccountingRule(input);
      expect(saved).toMatchObject({id:record.id,companyId,matchRfc:'AAA010101AAA',priority:7,
        deductiblePct:0,name:'AAA010101AAA',operationAccountCode:'602.01',direction:'RECIBIDO'});
      expect(await rules.deleteAccountingRule(companyId,saved.id)).toEqual({deleted:true});
      await new Promise(resolve=>setTimeout(resolve,0));
    });
    expect(filters[0]?.get('company_id')).toBe('eq.'+companyId);
    expect(filters[0]?.get('order')).toBe('priority.asc,updated_at.desc,id.asc');
    expect(Object.fromEntries(filters[1]!)).toMatchObject({company_id:'eq.'+companyId,direction:'eq.RECIBIDO',
      match_rfc:'eq.AAA010101AAA',match_clave_prod_serv:'is.null',match_uso_cfdi:'is.null'});
    expect(Object.fromEntries(filters[3]!)).toMatchObject({id:'eq.rule-1',company_id:'eq.'+companyId});
    expect(audit).toMatchObject(['RULE_UPSERT','RULE_DELETE'].map(action=>({
      action,actor_user_id:actor.id,company_id:companyId,entity_id:record.id
    })));
  }finally{auth.mockRestore();}
});

test('Sin criterio o si falla la lectura de reglas nunca se escribe una copia',async()=>{
  const calls:string[]=[];
  await withLocalQueries((_url,init)=>{
    calls.push(init?.method??'');
    return Response.json({message:'Sin acceso a las reglas'},{status:403});
  },async()=>{
    await expect(rules.upsertAccountingRule({...input,matchRfc:' '})).rejects.toThrow('al menos RFC');
    expect(calls).toHaveLength(0);
    await expect(rules.upsertAccountingRule(input)).rejects.toThrow('Sin acceso');
    expect(calls).toEqual(['GET']);
    await expect(rules.deleteAccountingRule(companyId,'otra')).rejects.toThrow('Sin acceso');
    await expect(rules.upsertAccountingRule({...input,id:'otra'})).rejects.toThrow('Sin acceso');
  });
});

test('Invitaciones, alcance y baja conservan el despacho y no transfieren identidad del actor',async()=>{
  const events:unknown[]=[];
  const createdAt='2026-01-01';
  const member={id:memberId,role:'CONTADOR' as const,workspaceId,userId:null,email:actor.email,
    status:'INVITADO' as const,invitedBy:'socio',createdAt,updatedAt:createdAt};
  const access={id:'acceso-1',userId:actor.id,companyId,memberId,roleOverride:'CLIENTE_LECTURA' as const,createdAt};
  const log={id:'log-1',companyId,actorUserId:actor.id,actorEmail:actor.email,action:'READ',
    entityType:'company',entityId:null,metadata:{},createdAt};
  await withLocalQueries((url,init)=>{
    if(!url.pathname.endsWith('/workspace-invites'))return Response.json({error:'Ruta inesperada'},{status:400});
    const body=JSON.parse(String(init?.body));
    events.push(body);
    return Response.json({ok:true,member,members:[member],companyAccess:[access],acceptedCount:1,logs:[log],log,
      role:'CLIENTE_LECTURA',canWrite:false,isReadOnlyClient:true});
  },async()=>{
    expect(await members.inviteWorkspaceMember({workspaceId,email:actor.email,role:'CONTADOR',companyIds:[companyId],
      invitedBy:'dato-no-confiable'})).toEqual(member);
    expect(await members.acceptPendingInvites()).toEqual({acceptedCount:1});
    expect(await members.listWorkspaceMembers(workspaceId)).toEqual([member]);
    await members.updateWorkspaceMemberRole(workspaceId,memberId,'AUXILIAR');
    expect(await members.assignCompanyAccess({workspaceId,memberId,companyIds:[companyId],roleOverride:'CLIENTE_LECTURA'})).toEqual([access]);
    expect(await members.getEffectiveCompanyRole(companyId)).toEqual({companyId,role:'CLIENTE_LECTURA',canWrite:false,isReadOnlyClient:true});
    await members.recordCompanyAuditLog({companyId,action:'READ',entityType:'company',actorUserId:'dato-no-confiable'});
    expect(await members.listCompanyAuditLogs(companyId,5)).toEqual([log]);
    await members.revokeWorkspaceMember(workspaceId,memberId);
  });
  expect(events).toEqual([
    {action:'INVITE_MEMBER',workspaceId,email:actor.email,role:'CONTADOR',companyIds:[companyId]},
    {action:'ACCEPT_PENDING_INVITES'},{action:'LIST_MEMBERS',workspaceId},
    {action:'UPDATE_MEMBER_ROLE',workspaceId,memberId,role:'AUXILIAR'},
    {action:'ASSIGN_COMPANY_ACCESS',workspaceId,memberId,companyIds:[companyId],roleOverride:'CLIENTE_LECTURA'},
    {action:'GET_COMPANY_ROLE',companyId},
    {action:'RECORD_COMPANY_AUDIT',companyId,auditAction:'READ',entityType:'company',entityId:null,metadata:{}},
    {action:'LIST_COMPANY_AUDIT',companyId,limit:5},{action:'REVOKE_MEMBER',workspaceId,memberId}
  ]);
});

test('Una denegación de acceso no se confunde con un rol válido ni un despacho vacío',async()=>{
  for(const status of [200,403]){
    await withLocalQueries(()=>Response.json({ok:false,error:'Usuario sin acceso'},{status}),async()=>{
      await expect(members.getEffectiveCompanyRole('empresa-ajena')).rejects.toThrow('Usuario sin acceso');
      await expect(members.listWorkspaceMembers('despacho-ajeno')).rejects.toThrow('Usuario sin acceso');
    });
  }
});
