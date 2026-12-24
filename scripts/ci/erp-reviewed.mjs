// Control suplementario. El comparador estricto conserva sus diferencias y su salida 2.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [replica, git] = process.argv.slice(2);
assert(process.argv.length===4 && replica && git, 'Se requieren manifiestos de réplica y Git, en ese orden');
const strict = spawnSync(process.execPath,[fileURLToPath(new URL('./erp-diff.mjs',import.meta.url)),replica,git],
  {encoding:'utf8',windowsHide:true});
assert.equal(strict.status,2,'Se esperaban diferencias conocidas en dos manifiestos válidos');
const read = f => JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const catalog = f => new Map(read(f).map(({kind,manifest})=>[kind,new Map(manifest)]));
const a = catalog(replica), b = catalog(git);
const {format,replica:only,bankRegistry} = read(new URL('./erp-reviewed.json',import.meta.url));
assert.equal(Object.keys(format).length,16);
assert.equal(Object.keys(only).length,6);
// La migración 20261230000015 añade la misma validación a las dos formas
// revisadas. Exigir el padrón completo en ambos lados o su ausencia en ambos.
const { marker, digest, name: target, pair: guarded } = bankRegistry;
const witnesses = [a, b].map(catalog => catalog.get('functions').get(marker));
if (witnesses.some(value => value !== undefined)) {
  assert.deepEqual(witnesses, [digest, digest], 'Padrón bancario incompleto o inesperado');
  assert(Object.hasOwn(format, target));
  format[target] = guarded;
}
const expected = [];
for (const [name,pair] of Object.entries(format)) {
  assert.deepEqual([a.get('functions').get(name),b.get('functions').get(name)],pair,name);
  expected.push({kind:'functions',name,side:'changed'});
}
for (const [name,hashes] of Object.entries(only)) {
  for (const kind of ['functions','function_owners','exec']) {
    assert(a.get(kind).has(name) && !b.get(kind).has(name),name);
    assert.equal(a.get(kind).get(name),hashes[kind],name+' '+kind);
    expected.push({kind,name,side:'left'});
  }
}
const order = (x,y) => x.kind.localeCompare(y.kind) || x.name.localeCompare(y.name);
assert.deepEqual(JSON.parse(strict.stdout).sort(order),expected.sort(order),'Inventario distinto al revisado');
console.log('34 entradas revisadas. 16 pares de cuerpos, 5 RPC de compatibilidad y 1 función de plataforma.');
