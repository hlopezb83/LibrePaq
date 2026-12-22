// Ejecutar en el cliente Node desechable que comparte solo el loopback del PostgreSQL de ensayo.
import assert from 'node:assert/strict';
import { networkInterfaces } from 'node:os';
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

assert.equal(process.env.ERP_TEST_ONLY, 'isolated-26');
assert(Object.values(networkInterfaces()).flat().every(address => address.internal));
assert(process.env.TEST_SERVICE);
const actors = ['owner','socio','contador','auxiliar','limited','client','readonly','clientOverride','admin',
  'support','billing','impersonated','suspended','revoked','other','invite','restricted'];
const sessions = {};
for (const who of actors) {
  const email = who.toLowerCase()+'@example.test';
  const password = randomUUID()+'Aa4!';
  const call = async (path, body) => {
    const response = await fetch('http://127.0.0.1:9999/'+path,{
      method:'POST', redirect:'error',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.TEST_SERVICE},
      body:JSON.stringify(body)
    });
    if (!response.ok) throw Error('Auth local '+who+' '+response.status);
    return response.json();
  };
  await call('admin/users',{email,password,email_confirm:true});
  const token = await call('token?grant_type=password',{email,password});
  assert(token.access_token);
  sessions[who] = {access:token.access_token};
}
writeFileSync('/tmp/actors26.json',JSON.stringify(sessions),{mode:0o600,flag:'wx'});
console.log('Perfiles de prueba',Object.keys(sessions).length);
