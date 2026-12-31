import {expect,mock,test} from 'bun:test';
import {adminApi as admin} from '../src/lib/api/admin.api';
import {supabaseCloudApi as cloud} from '../src/lib/supabase/supabase-client-facade';
import {companiesAndAccountsApi as main} from '../src/lib/api/companies-and-accounts.api';
import {workspaceMembersApi as members} from '../src/lib/api/workspace-members.api';
import {guestDemoRbac as demo, resetGuestDemoRbacState} from '../src/lib/sandbox/guest-demo-rbac';
import {localHttp} from './operacion-http';
import {replace} from './recorrido-archivos';

const companyId='empresa/1';
const profile={name:'Logística Norte',rfc:'AAA010101AAA',regimenFiscal:'601',codigoPostal:'01000'};
const account={companyId,name:'Cuenta USD',code:'102-01-006',parentCode:'102-01',level:3,type:'ACTIVO',
  nature:'DEUDORA',isAffectable:true,currency:'USD' as const,initialBalance:203.07,satGroupCode:'102.02'};
const workspaceId='grupo/1',memberId='usuario/2';
const alert={id:'aviso',title:'Mantenimiento',message:'Reabrimos a las 10',active:true,type:'info' as const,
  createdAt:'2025-10-12',updatedAt:'2025-10-13'};

test('La invitación, cambios de rol y revocación se limitan al despacho y miembro escogidos',()=>localHttp(async log=>{
  const email='cliente@example.invalid';
  await members.listWorkspaceMembers(workspaceId);
  await members.inviteWorkspaceMember({workspaceId,email,role:'CLIENTE_LECTURA',companyIds:[companyId]});
  await members.acceptPendingInvites();
  await members.updateWorkspaceMemberRole(workspaceId,memberId,'CONTADOR');
  await members.assignCompanyAccess({workspaceId,memberId,companyIds:[companyId],roleOverride:'AUXILIAR'});
  await members.assignCompanyAccess({workspaceId,memberId,companyIds:[]});
  await members.getEffectiveCompanyRole(companyId);
  await members.revokeWorkspaceMember(workspaceId,memberId);
  const prefix='/api/workspaces/grupo%2F1/members';
  expect(log.map(r=>[r.method,r.path])).toEqual([
    ['GET',prefix],['POST',prefix+'/invite'],['POST','/api/workspaces/invites/accept'],
    ['PATCH',prefix+'/usuario%2F2/role'],['PUT',prefix+'/usuario%2F2/companies'],
    ['PUT',prefix+'/usuario%2F2/companies'],['GET','/api/companies/empresa%2F1/effective-role'],
    ['POST',prefix+'/usuario%2F2/revoke']
  ]);
  expect(log[1]!.body).toEqual({email,role:'CLIENTE_LECTURA',companyIds:[companyId]});
  expect(log[3]!.body).toEqual({role:'CONTADOR'});
  expect(log[4]!.body).toEqual({companyIds:[companyId],roleOverride:'AUXILIAR'});
  expect(log[5]!.body).toEqual({companyIds:[],roleOverride:null});
}));

test('La bitácora no acepta un actor enviado por la interfaz y limita las filas solicitadas',()=>localHttp(async log=>{
  const event={companyId,action:'CAMBIO',entityType:'cuenta',actorUserId:'ajeno',actorEmail:'no@example.invalid'};
  await members.recordCompanyAuditLog(event);
  await members.listCompanyAuditLogs(companyId,12);
  expect(log[0]!.body).toEqual({action:'CAMBIO',entityType:'cuenta',entityId:null,metadata:{}});
  expect(log[0]!.path).toBe('/api/companies/empresa%2F1/audit-logs');
  expect(log[1]!.path).toBe(log[0]!.path);
  expect(log[1]!.query.get('limit')).toBe('12');
}));

test('La ficha empresarial separa edición, cambio de periodo y consulta de auxiliar acumulado',()=>localHttp(async log=>{
  await main.getCompanies();
  await main.createCompany({...profile,initialBankBalance:8531.65,createOpeningEntry:true});
  await main.updateCompany(companyId,profile);
  await main.updateCompanyPeriod(companyId,2026,9);
  await main.getDashboard(companyId,2026,9);
  await main.getAccountLedger(companyId,'cuenta/1',2026,2,9);
  await main.createAccount(account);
  await main.deleteCompany(companyId);
  expect(log[1]!.body).toMatchObject({initialBankBalance:8531.65,createOpeningEntry:true});
  expect(log[2]!.body).toEqual(profile);
  expect(log[3]!.body).toEqual({currentYear:2026,currentPeriod:9});
  expect(log[3]!.path).toBe('/api/companies/empresa%2F1/period');
  expect(log[4]!.query.get('companyId')).toBe(companyId);
  expect(log[5]!.path).toBe('/api/accounts/cuenta%2F1/ledger');
  expect(Object.fromEntries(log[5]!.query)).toEqual({companyId,year:'2026',period:'2',periodTo:'9'});
  expect(log[6]!.body).toEqual(account);
  expect(log[7]!.method).toBe('DELETE');
  expect(log[7]!.path).toBe(log[2]!.path);
}));

test('La consulta previa avisa de pólizas o extractos y propaga errores del respaldo',()=>localHttp(async log=>{
  expect(await main.checkCatalogReplaceEligibility(companyId)).toEqual({canReplace:false,hasPolizas:true,hasBankLines:false});
  expect(await main.checkCatalogReplaceEligibility(companyId)).toEqual({canReplace:false,hasPolizas:false,hasBankLines:true});
  await expect(main.checkCatalogReplaceEligibility(companyId)).rejects.toThrow('Acceso denegado');
  expect(log.map(r=>r.method+' '+r.path)).toEqual(Array(3).fill('GET /api/companies/empresa%2F1/backup'));
},(_r,index)=>index===0?Response.json({polizas:[{id:'p'}]}):index===1?Response.json({bankStatementLines:[{id:'b'}]}):
  Response.json({error:'Acceso denegado'},{status:403})));

test('Importar y editar respetan saldo y moneda y no ocultan rechazos de eliminación',()=>localHttp(async log=>{
  await main.getAccounts(companyId,2026,9);
  expect(await main.batchImportAccounts(companyId,[account])).toEqual({importedCount:1,updatedCount:0});
  expect(await main.updateAccount('cuenta/1',account)).toEqual({updated:true});
  expect(await main.deleteAccount('cuenta/1')).toEqual({deleted:false,hasMovements:true});
  expect(log[0]!.query.get('companyId')).toBe(companyId);
  expect(log.map(r=>r.method+' '+r.path)).toEqual([
    'GET /api/accounts','POST /api/accounts/batch-import','PUT /api/accounts/cuenta%2F1','DELETE /api/accounts/cuenta%2F1'
  ]);
  expect(log[1]!.body).toEqual({companyId,rows:[account]});
  expect(log[2]!.body).toMatchObject({initialBalance:203.07,currency:'USD'});
},r=>Response.json(r.method==='DELETE'?{deleted:false,hasMovements:true}:r.method==='PUT'?{updated:true}:
  r.method==='POST'?{importedCount:1,updatedCount:0}:[])));

test('Administración distingue permisos insuficientes, cambios de rol y rechazo de eliminación',()=>localHttp(async log=>{
  await admin.getAdminSatHealth();
  await admin.getAdminCompanyDetail(companyId);
  await admin.setAdminUserStatus(memberId,{status:'SUSPENDIDO',reason:'Baja'});
  await admin.setAdminUserRole(memberId,'SUPPORT_READONLY');
  await expect(admin.deleteAdminCompany(companyId)).rejects.toThrow('Sin permiso');
  expect(log.map(r=>r.method+' '+r.path)).toEqual([
    'GET /api/admin/sat-health','GET /api/admin/companies/empresa%2F1/detail',
    'PATCH /api/admin/users/usuario%2F2/status','PATCH /api/admin/users/usuario%2F2/role',
    'DELETE /api/admin/companies/empresa%2F1'
  ]);
  expect(log[2]!.body).toEqual({status:'SUSPENDIDO',reason:'Baja'});
  expect(log[3]!.body).toEqual({platformRole:'SUPPORT_READONLY'});
},r=>r.method==='DELETE'?Response.json({error:'Sin permiso'},{status:403}):Response.json({})));

test('Los avisos activos toleran respuestas no JSON, errores de red y baja del anuncio',()=>localHttp(async log=>{
  const create={title:alert.title,message:alert.message,type:alert.type};
  expect(await admin.publishBroadcast(create)).toEqual(alert);
  expect(await admin.getActiveBroadcast()).toEqual(alert);
  for(let i=0;i<3;i++)expect(await admin.getActiveBroadcast()).toBeNull();
  await admin.clearBroadcast();
  expect(log[0]!.body).toEqual(create);
  expect(log[0]!.path).toBe('/api/admin/broadcast');
  expect(log.at(-1)!.method).toBe('DELETE');
  expect(log.at(-1)!.path).toBe(log[0]!.path);
},(_r,i)=>{
  if(i===2)return new Response('<html/>',{headers:{'content-type':'text/html'}});
  if(i===3)return new Response(null,{status:503});
  if(i===4)throw Error('Sin red');
  return Response.json(alert);
}));

test('Avisos locales descarta anuncios caducados, inactivos o dañados y notifica cambios de almacenamiento',()=>{
  const storage=new Map<string,string>();
  const restoreStorage=replace(globalThis,'localStorage',{setItem:storage.set.bind(storage),
    getItem:storage.get.bind(storage),removeItem:storage.delete.bind(storage)});
  const notify=mock(()=>{});
  const events=new EventTarget();
  events.addEventListener('storage',notify);
  const restoreWindow=replace(globalThis,'window',events);
  try{
    admin.setBroadcastMessage(alert);
    expect(admin.getBroadcastMessage()).toEqual(alert);
    admin.setBroadcastMessage({...alert,expiresAt:'2001-01-01'});
    expect(admin.getBroadcastMessage()).toBeNull();
    admin.setBroadcastMessage({...alert,active:false});
    expect(admin.getBroadcastMessage()).toBeNull();
    for(const key of storage.keys())storage.set(key,'{');
    expect(admin.getBroadcastMessage()).toBeNull();
    admin.setBroadcastMessage(null);
    expect(storage.size).toBe(0);
    expect(notify).toHaveBeenCalledTimes(4);

    cloud.setBroadcastMessage(alert);
    expect(cloud.getBroadcastMessage()).toEqual(alert);
    expect(admin.getBroadcastMessage()).toEqual(alert);
    cloud.setBroadcastMessage(null);
    expect(admin.getBroadcastMessage()).toBeNull();
    expect(storage.size).toBe(0);
    expect(notify).toHaveBeenCalledTimes(6);
  }finally{restoreWindow();restoreStorage();}
});

test('La demo reemplaza accesos, limita la bitácora y permite volver a invitar tras revocar', async () => {
  const invite = {workspaceId, email:' Cliente@EXAMPLE.invalid ', role:'CLIENTE_LECTURA' as const, companyIds:[companyId]};
  try {
    const created = await demo.inviteWorkspaceMember(invite);
    expect(created).toMatchObject({status:'INVITADO', email:'cliente@example.invalid', role:invite.role});
    expect(created.companyAccess?.map(a => [a.companyId, a.memberId])).toEqual([[companyId, created.id]]);
    await expect(demo.inviteWorkspaceMember({...invite, email:created.email})).rejects.toThrow('ya está registrado');
    expect(await demo.acceptPendingInvites()).toEqual({acceptedCount:0});
    await expect(demo.updateWorkspaceMemberRole('otro', created.id, 'SOCIO')).rejects.toThrow('Miembro no encontrado');
    await demo.updateWorkspaceMemberRole(workspaceId, created.id, 'CONTADOR');
    const access = await demo.assignCompanyAccess({
      workspaceId, memberId:created.id, companyIds:['c2','c3'], roleOverride:'AUXILIAR'
    });
    expect(access.map(a => [a.companyId, a.roleOverride])).toEqual([['c2','AUXILIAR'],['c3','AUXILIAR']]);
    const current = (await demo.listWorkspaceMembers(workspaceId)).find(m => m.id === created.id);
    expect(current).toMatchObject({role:'CONTADOR', companyAccess:access});
    expect((await demo.revokeWorkspaceMember(workspaceId, created.id)).status).toBe('REVOCADO');
    expect((await demo.inviteWorkspaceMember(invite)).id).not.toBe(created.id);

    const event = await demo.recordCompanyAuditLog({companyId, action:'CAMBIO', entityType:'member', entityId:created.id});
    expect(event).toMatchObject({companyId, action:'CAMBIO', entityId:created.id, actorUserId:'usr_guest_demo'});
    expect(await demo.listCompanyAuditLogs(companyId, 1)).toEqual([event]);
    expect((await demo.listCompanyAuditLogs('c2')).some(row => row.id === event.id)).toBe(false);
    expect(await demo.getEffectiveCompanyRole(companyId)).toMatchObject({role:'OWNER', canWrite:true});
  } finally {
    resetGuestDemoRbacState();
  }
});
