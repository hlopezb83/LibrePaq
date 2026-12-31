// Prueba complementaria de PostgREST en el laboratorio de dos empresas ficticias.
// No admite URL ni credenciales de proyecto. Las sesiones locales se eliminan con el cliente.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

assert.equal(process.env.ERP_TEST_ONLY, 'isolated-26');
assert(Object.values(networkInterfaces()).flat().every(addr => addr.internal));
const sessions = JSON.parse(readFileSync('/tmp/actors26.json','utf8'));
const keys = Object.fromEntries(Object.entries(sessions).map(([id,x])=>[id,x.access]));
keys.anon = process.env.TEST_ANON;
keys.service = process.env.TEST_SERVICE;
const closers = ['owner','socio','contador'];
const staff = [...closers,'auxiliar','limited'];
const readers = [...staff,'client','readonly','clientOverride','admin','support','service','billing','impersonated'];
const denied = ['suspended','revoked','other','invite','restricted','anon'];
assert.deepEqual(Object.keys(keys).sort(),[...readers,...denied].sort());
assert(Object.values(keys).every(Boolean));

async function api(who, path, payload) {
  const response = await fetch('http://127.0.0.1:3000/' + path, {
    redirect:'error', method: payload ? 'POST' : 'GET',
    headers:{ Authorization:'Bearer ' + keys[who], 'Content-Type':'application/json' },
    body: payload && JSON.stringify(payload)
  });
  const text = await response.text();
  return { status:response.status, data:text ? JSON.parse(text) : null };
}

if (process.argv.includes('--firm')) {
  await verifyDelegations();
} else {
  await verifyContracts();
  await verifyRoles();
}

async function verifyContracts() {
  // Inspección OpenAPI mediante GET. Ninguna ruta administrativa se ejecuta.
  const replica = process.argv.includes('--compat');
  const contracts = {
    admin_delete_company_cascade: ['p_company_id'],
    admin_delete_workspace_data: ['p_target_user_id'],
    assert_period_unlocked: ['p_company_id','p_ejercicio','p_periodo'],
    create_organization_for_company: ['p_company_id','p_name','p_org_id','p_owner_email','p_owner_name'],
    create_poliza_atomic: ['p_cfdi_id','p_movements','p_poliza'],
    close_year_poliza_atomic: ['p_company_id','p_ejercicio','p_movements','p_poliza','p_switch_to_period_13'],
  };
  const archived = ['accept_organization_invitation','import_sat_69b_batch','is_org_member','role_rank',
    'update_poliza_atomic','upsert_demo_fiel_credentials','user_can_write_company','user_has_company_access'];
  for (const who of ['service','owner','anon']) {
    const {status,data} = await api(who,'');
    assert.equal(status,200);
    for (const name of archived) assert(!data.paths['/rpc/'+name],name);
    for (const [name,args] of Object.entries(contracts)) {
      const def = data.paths['/rpc/'+name];
      const visible = name==='close_year_poliza_atomic' ? who==='owner'
        : replica && who!=='anon' && (who==='service' || !name.startsWith('admin_delete_'));
      assert.equal(Boolean(def),visible,who+' '+name);
      if (visible) assert.deepEqual(Object.keys(def.post.parameters[0].schema.properties).sort(),args,name);
    }
  }
}

async function verifyRoles() {
  const fixture = await api('service','companies?select=id,rfc&id=in.(demo-26,other-26)&order=id');
  assert.deepEqual(fixture.data,[{id:'demo-26',rfc:'AAA010101AAA'},{id:'other-26',rfc:'BBB010101BBB'}]);
  const payload = {
    p_company_id:'demo-26', p_ejercicio:2026, p_poliza:{concepto:'Cierre'},
    p_movements:[{id:'mov_a',account_id:'account-a',cargo:20,abono:0},
      {id:'mov_b',account_id:'account-b',cargo:0,abono:20}], p_switch_to_period_13:true
  };
  const canonical = 'rpc/erp_close_year';
  const previous = 'rpc/close_year_poliza_atomic';
  const close = (who, path=canonical) => api(who,path,payload);
  // Comprobar el enrutamiento real. OpenAPI puede ocultar una sobrecarga ambigua.
  for (const extra of [{p_usd_poliza:null},{p_usd_movements:[]},{p_usd_poliza:{},p_usd_movements:[]}]) {
    const blocked = await api('owner',previous,{...payload,...extra});
    assert.equal(blocked.status,404);
    assert.equal(blocked.data?.code,'PGRST202');
  }
  for (const route of [canonical,previous]) {
    const stale = await api('contador',route,{...payload,p_movements:[
      {...payload.p_movements[0],cargo:21},{...payload.p_movements[1],abono:21}
    ]});
    assert.equal(stale.status,400);
    assert.match(stale.data?.message,/^CIERRE_DESACTUALIZADO:/);
  }
  const runs = await Promise.all(closers.flatMap(who=>[close(who),close(who,previous)]));
  const id = runs[0].data?.polizaId;
  const folio = runs[0].data?.folio;
  assert(id && folio && runs.every(r => r.status === 200 && r.data.closed && r.data.utilidadTraspasada===20 && r.data.polizaId === id && r.data.folio===folio));
  const {p_switch_to_period_13, ...fourArgs} = payload;
  const defaulted = await api('owner',previous,fourArgs);
  assert.equal(defaulted.status,200);
  assert.equal(defaulted.data?.polizaId,id);
  assert.equal(defaulted.data?.switchedToPeriod13,true);
  const check = (who, status, want) => assert(want ? status === 200 : [401,403].includes(status), who+' '+status);
  for (const who of Object.keys(keys)) {
    const canClose = closers.includes(who);
    check(who,(await close(who)).status,canClose);
    const oldClient = await close(who,previous);
    check(who,oldClient.status,canClose);
    if (canClose) assert.equal(oldClient.data.polizaId,id);
    const rows = await api(who,'polizas?select=id&company_id=eq.demo-26');
    if (readers.includes(who)) assert.deepEqual(rows.data,[{id}]);
    else assert([401,403].includes(rows.status) || (rows.status===200 && rows.data.length===0));
    if (['restricted','client','revoked','auxiliar',...closers].includes(who)) {
      const logs = await api(who,'audit_logs?select=actor_role&company_id=eq.demo-26&entity_type=eq.polizas');
      assert.equal(logs.status,200);
      assert.equal(logs.data.length>0,canClose);
    }
    if (process.argv.includes('--access')) {
      const certs = await api(who,'fiel_credentials?select=company_id&company_id=in.(demo-26,other-26)&order=company_id');
      const feed = await api(who,'platform_broadcasts?select=id&id=like.qa37-*&order=id');
      const registry = await api(who,'sat_efos_69b?select=situacion&rfc=eq.ZZL010101AAA');
      for (const result of [certs,feed,registry]) check(who,result.status,who!=='anon');
      if (who !== 'anon') {
        const expected = who === 'restricted' ? ['other-26'] : who === 'limited' ? ['demo-26']
          : [...staff,'service'].includes(who) ? ['demo-26','other-26'] : [];
        assert.deepEqual(certs.data.map(r=>r.company_id), expected, who);
        assert.deepEqual(feed.data.map(r=>r.id), ['admin','service'].includes(who)
          ? ['qa37-expired','qa37-future','qa37-today'] : who==='suspended' ? [] : ['qa37-today'],who);
        assert.deepEqual(registry.data,who==='suspended' ? [] : [{situacion:'PRESUNTO'}],who);
      }
    }
    if (!process.argv.includes('--dossier')) continue;
    // Ser propietario de la empresa no sustituye el alta explícita en el despacho.
    const canRead = staff.includes(who) && who!=='owner';
    const dossier = p_cmd => api(who,'rpc/fiscal_dossier',{
      p_company:'demo-26',p_month:202607 + Math.max(0,staff.indexOf(who)),p_cmd
    });
    const list = await dossier({action:'list'});
    check(who,list.status,canRead);
    if (canRead) assert.equal(list.data.canApprove,canClose);
    check(who,(await api(who,'fiscal_evidence?select=id')).status,false);
    check(who,(await api(who,'fiscal_staff_accreditations?select=user_id')).status,false);
    check(who,(await api(who,'fiscal_staff_accreditations',{
      workspace_id:'ws_test',user_id:who,approved_by:'qa',approved_at:'2026-01-01',reason:'qa'
    })).status,false);
    const sent = await dossier({
      action:'upload', pdf:Buffer.from('%PDF-1.4\nensayo '+who+'\n%%EOF').toString('base64'),
      data:{kind:'declaration',rfc:'AAA010101AAA',name:'test.pdf',folio:'LAB'+who.toUpperCase(),
        reason:'Ensayo local',replaces:'',filedOn:'2026-12-15',reference:'',paidOn:'',update:0,surcharge:0,
        concepts:[{code:'IVA',cents:0,favor:100},{code:'IVA-RET',cents:400,update:3,surcharge:5}]}
    });
    check(who,sent.status,canRead);
  }
  console.log('19 perfiles correctos, 6 cierres simultáneos por dos rutas y una póliza',process.argv.slice(2).join(' ') || 'base');
}

async function verifyDelegations() {
  const org='demo-26', other='other-26';
  const manage=(who,member=null,allow=null,company=org,uid=member?.userId??null)=>
    api(who,'rpc/fiscal_manage_staff',{p_company:company,p_user:uid,p_member:member?.id??null,p_allow:allow});
  const dossier=(who,company=org,p_cmd={action:'list'})=>
    api(who,'rpc/fiscal_dossier',{p_month:202606,p_company:company,p_cmd});
  function forbidden(res, label) {
    assert([401,403].includes(res.status),label+' '+res.status);
  }
  for (const who of Object.keys(keys)) {
    if (who!=='owner') {
      forbidden(await manage(who),who+' personal');
      forbidden(await dossier(who),who+' expediente');
    }
    forbidden(await api(who,'fiscal_firms?select=*'),who+' padrón');
    forbidden(await api(who,'fiscal_company_grants?select=*'),who+' permisos');
  }
  const team=await manage('owner');
  assert.equal(team.status,200);
  assert.equal(team.data.verified,true);
  const candidates=team.data.members;
  assert.deepEqual(candidates.map(m=>m.id).sort(),['auxiliar','contador','impersonated','limited','socio']);
  assert(candidates.every(m=>!m.authorized));
  for (const company of [org,other]) assert.equal((await dossier('owner',company)).data.canApprove,true);
  const accountant=candidates.find(m=>m.id==='contador');
  const assistant=candidates.find(m=>m.id==='auxiliar');
  const restricted=(await manage('owner',null,null,other)).data.members.find(m=>m.id==='restricted');
  assert(restricted);
  forbidden(await manage('owner',restricted,true),'Fuera de ámbito');
  forbidden(await manage('owner',accountant,true,org,assistant.userId),'Identidad cambiada');
  for (const m of candidates) {
    assert.equal((await manage('owner',m,true)).status,200);
    const access=await dossier(m.id);
    if (m.id==='impersonated') forbidden(access,'Soporte activo');
    else {
      assert.equal(access.status,200);
      assert.equal(access.data.canApprove,['contador','socio'].includes(m.id));
    }
    forbidden(await manage(m.id,assistant,true),'Sin subdelegación');
    forbidden(await dossier(m.id,other),'Otro RFC');
  }
  const pdf=Buffer.from('%PDF-1.4\nsólo ensayo\n%%EOF').toString('base64');
  const upload=await dossier('auxiliar',org,{action:'upload',pdf,
    data:{kind:'declaration',rfc:'AAA010101AAA',name:'test.pdf',folio:'PRUEBA50',
      reason:'Ensayo local',replaces:'',filedOn:'2026-07-15',reference:'',paidOn:'',update:0,surcharge:0,
      concepts:[{code:'IVA',cents:0,favor:100}]}});
  assert.equal(upload.status,200,upload.data.message);
  const download={action:'download',id:upload.data.id};
  assert.equal((await dossier('owner',org,download)).data.pdf,pdf);
  assert.equal((await dossier('contador',org,download)).data.pdf,pdf);
  forbidden(await dossier('auxiliar',org,{action:'approve'}),'Revisión de auxiliar');
  assert.equal((await manage('owner',accountant,false)).status,200);
  forbidden(await dossier('contador',org,download),'Retiro inmediato');
  assert.equal((await dossier('auxiliar',org,download)).data.pdf,pdf);
  console.log('Titular, delegación por cliente, archivo privado y retiro verificados con sesiones locales.');
}
