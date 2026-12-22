// Compilar para Node y ejecutar exclusivamente dentro del cliente local sin redes externas.
import { createClient } from '@supabase/supabase-js';
import { upsertEfos69BBatch } from '../../supabase/functions/sat-status-verify/efos-69b-service.ts';
import assert from 'node:assert/strict';
const key = process.env.TEST_SERVICE;
if (!key) throw new Error('Se necesita el cliente local del laboratorio');
const local = createClient('http://127.0.0.1:3000', key, {
  // El contenedor sirve PostgREST directamente, sin la pasarela de Supabase.
  global: { fetch: new Proxy(fetch, { apply(request, _this, [url, init]) {
    const target = new URL(String(url));
    assert.equal(target.origin,'http://127.0.0.1:3000');
    target.pathname = target.pathname.replace(/^\/rest\/v1\//, '/');
    return request(target, { ...init, redirect: 'error' });
  } }) },
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const statuses = ['Presunto', 'Definitivo', 'Desvirtuado', 'Sentencia favorable'];
const records = statuses.map((situacion, i) => ({
  rfc: 'QA' + String.fromCharCode(65 + i) + '010101AAA',
  nombre: 'Ensayo', situacion, publicacionDof: '2026-10-08',
}));
const upload = (rows: typeof records) => upsertEfos69BBatch(local, { action:'UPSERT_69B_BATCH', records:rows });
for (const batch of [records, records]) {
  const result = await upload(batch);
  assert(result.ok && result.upsertedCount === 4,result.ok ? String(result.upsertedCount) : result.error);
}
const skip = await upload([{ ...records[1]!, situacion:'Presunto' }]);
assert(skip.ok && skip.skippedConclusiveCount === 1);
const bad = await upload([{ ...records[0]!, situacion:'Sin clasificación' }]);
assert(!bad.ok && bad.status === 400);
const { data, error } = await local.from('sat_efos_69b').select('situacion,status,fecha_publicacion,publicacion_dof')
  .in('rfc', records.map(r => r.rfc)).order('rfc');
assert.equal(error,null);
assert.deepEqual(data?.map(x => [x.situacion,x.status]),[
  ['PRESUNTO','PRESUNTO_EFOS'],['DEFINITIVO','DEFINITIVO_EFOS'],
  ['DESVIRTUADO','DESVIRTUADO'],['FAVORABLE','LIMPIO'],
]);
assert(data?.every(r => r.fecha_publicacion==='2026-10-08' && r.publicacion_dof===r.fecha_publicacion));
console.log('69-B · cuatro estados, reintento, precedencia, fecha y rechazo del lote desconocido verificados');
