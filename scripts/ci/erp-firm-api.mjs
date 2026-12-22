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
