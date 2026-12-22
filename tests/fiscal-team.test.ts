import { expect, test } from 'bun:test';
import { Hono } from 'hono';
import { db } from '../src/server/connection';
import { initDatabase, createCompanyRecord } from '../src/server/db';
import { fiscalRoutes } from '../src/server/routes/fiscal.routes';
import { manageTeam } from '../src/server/repositories/fiscal-team.repo';

test('Titular verificado sin autoinvitación, autorización fiscal por empresa y bajas sin herencia',async()=>{
  initDatabase();
  const owner='qa50firm-user', workspace='ws_qa50firm';
  const make=(rfc:string,userId=owner)=>createCompanyRecord({name:'Prueba',rfc,regimenFiscal:'601',
    codigoPostal:'06600',currentYear:2026,currentPeriod:10,userId}).id;
  const a=make('AAA010101AAA'), b=make('BBB010101BBB'), c=make('CCC010101CCC','qa50other');
  const api=new Hono().route('/api',fiscalRoutes);
  async function call(actor:string,code:number,change?:object,companyId=a,team=true) {
    const response=await api.request('/api/fiscal-dossier'+(team?'-team':''),{method:'POST',
      headers:{'Content-Type':'application/json','x-user-id':actor},
      body:JSON.stringify({companyId,change,month:202610,action:'list'})});
    const data=await response.json();
    expect(response.status,JSON.stringify(data)).toBe(code);
    return data;
  }
  const list=(user:string,code:number,company=a)=>call(user,code,undefined,company,false);
  const grant={id:'emp50',userId:'e50',allow:true};
  function member(id:string,user:string,role:string,status='ACTIVO') {
    db.run(`INSERT INTO workspace_members(id,workspace_id,user_id,email,role,status,invited_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'qa','2026','2026')`,[id,workspace,user,id+'@example.test',role,status]);
  }
  member('emp50','e50','CONTADOR');
  member('aux50','a50','AUXILIAR');
  member('client50','c50','CLIENTE_LECTURA');
  member('inv50','i50','SOCIO','INVITADO');
  expect(await call(owner,200)).toEqual({verified:false,members:[]});
  await call(owner,403,grant);
  await list(owner,403);
  db.run("INSERT INTO fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(?,?,'ensayo')",[workspace,owner]);
  for(const id of [a,b]) expect((await list(owner,200,id)).canApprove).toBe(true);
  expect(manageTeam(c,owner,'')).toBeNull();
  expect((await call(owner,200)).members).toEqual([
    {id:'aux50',userId:'a50',canApprove:false,authorized:false},
    {id:'emp50',userId:'e50',canApprove:true,authorized:false}
  ]);
  for (const payload of [{...grant,userId:'a50'},{...grant,allow:'false'},
    {id:'client50',userId:'c50',allow:true},{id:'inv50',userId:'i50',allow:true}]) await call(owner,403,payload);
  await list('e50',403);
  for(let i=0;i<2;i++) expect((await call(owner,200,grant)).members[1].authorized).toBe(true);
  expect((await list('e50',200)).canApprove).toBe(true);
  await list('e50',403,b);
  await call('e50',403,grant);
  await call(owner,200,{...grant,allow:false});
  await list('e50',403);
  await call(owner,200,grant);
  db.run("UPDATE workspace_members SET role=role WHERE id='emp50'");
  await list('e50',200);
  db.run("UPDATE workspace_members SET role='AUXILIAR' WHERE id='emp50'");
  await list('e50',403);
  await call(owner,200,grant);
  expect((await list('e50',200)).canApprove).toBe(false);
  db.run("INSERT INTO company_member_access(id,member_id,company_id,role_override,created_at) VALUES('scope50','emp50',?,'CONTADOR','2026')",[b]);
  await call(owner,403,grant);
  await call(owner,200,grant,b);
  expect((await list('e50',200,b)).canApprove).toBe(false);
  db.run("DELETE FROM company_member_access WHERE id='scope50'");
  await list('e50',403,b);
  await list('e50',403);
  await call(owner,200,grant);
  member('dup50','e50','CONTADOR');
  await list('e50',403);
  db.run("DELETE FROM workspace_members WHERE id='emp50'");
  expect(db.query('SELECT 1 FROM fiscal_company_grants WHERE workspace_id=? AND revoked_at IS NULL').get(workspace)).toBeNull();
  make('DDD010101DDD','qa50firm-collision');
  await list(owner,403);
  db.run('UPDATE fiscal_firms SET workspace_id=?,revoked_at=CURRENT_TIMESTAMP WHERE owner_user_id=?',[owner,owner]);
  await list(owner,403);
  await call(owner,403,grant);
});
