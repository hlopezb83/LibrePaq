import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Descriptores linux/amd64 fijados por digest e ID de configuración.
const lock = JSON.parse(readFileSync(new URL('./ci-images.lock.json', import.meta.url), 'utf8'));
const hash = /^sha256:[0-9a-f]{64}$/;
const services = {};
for (const [tag, entry] of Object.entries(lock)) {
  const match = tag.match(/^public\.ecr\.aws\/supabase\/(postgres|storage-api|postgrest|gotrue|edge-runtime):v?\d+(?:\.\d+)+$/);
  const node = /^node:\d+\.\d+\.\d+-bookworm(?:-slim)?$/.test(tag);
  assert.ok(match || node, 'Origen no permitido');
  assert.match(entry.id, hash);
  assert.match(entry.digest, hash);
  const name = match?.[1] ?? (tag.endsWith('-slim') ? 'gateway' : 'node');
  assert.ok(!services[name], 'Servicio duplicado');
  services[name] = tag;
}
export function selection(scope) {
  const names = ['postgres','gotrue','postgrest','storage-api','edge-runtime','gateway','node'];
  const sizes = { sql: 1, lc: 4, both: 6 };
  assert.ok(Object.hasOwn(sizes, scope), 'Grupo de imágenes desconocido');
  assert.ok(names.every(name => services[name]), 'Faltan imágenes fijadas');
  return Object.fromEntries(names.slice(0, sizes[scope]).map(name =>
    [name === 'postgres' ? 'db' : name === 'storage-api' ? 'storage' : name, services[name]]));
}

export function pin(tag, repo = process.env.GITHUB_REPOSITORY) {
  assert.ok(Object.hasOwn(lock, tag), 'Imagen sin SHA-256 aprobado');
  const { digest, id } = lock[tag];
  const name = tag.startsWith('node:') ? 'docker.io/library/node' : tag.split(':')[0];
  const project = repo?.toLowerCase();
  const known = ['jfcaicedoobando-arch/librecarga', 'hlopezb83/librepaq'].includes(project);
  const mirror = known ? 'ghcr.io/' + project + '-ci@' + digest : null;
  return { id, digest, origin: name + '@' + digest, mirror };
}

// La selección por trabajo es un subconjunto del mismo catálogo de seis imágenes.
// Los reintentos parciales conservan los resultados correctos de la misma ejecución.
const digestOf = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function imageBatch(env = process.env, attempt = env.GITHUB_RUN_ATTEMPT) {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, GITHUB_SHA: commit } = env;
  assert.match(repo, /^[\w.-]+\/[\w.-]+$/);
  assert.match(run, /^[1-9]\d*$/);
  assert.match(commit, /^[a-f0-9]{40}$/);
  assert.match(attempt, /^[1-9]\d*$/);
  assert.ok(Number(attempt) <= Number(env.GITHUB_RUN_ATTEMPT));
  const images = Object.values(selection('both')).map(tag => [tag, lock[tag].digest, lock[tag].id]);
  return attempt + '.' + digestOf([repo, run, attempt, commit, 'linux/amd64', images]);
}

export function verifyBatch(batch, env = process.env) {
  assert.equal(batch, imageBatch(env, batch?.split('.')[0]), 'Lote de imágenes diferente');
}

export function imageReceipt(batch, scope, { slot, lc, lp } = {}) {
  const tags = Object.values(selection(scope));
  if (scope !== 'both') return digestOf([batch, scope, tags]);
  assert.ok(slot === 'stable' || slot === 'paired');
  for (const sha of [lc, lp]) assert.match(sha, /^[a-f0-9]{40}$/);
  return digestOf([batch, scope, tags, slot, lc, lp]);
}

export function verifyImageJobs(jobs, scope, env = process.env) {
  const sql = scope === 'lc' ? jobs.database : jobs['librecarga-sql'];
  const matrix = JSON.parse(jobs['bridge-plan'].outputs.matrix);
  assert.equal(new Set(matrix.map(pair => pair.slot)).size, matrix.length, 'Perfil duplicado');
  assert.ok(sql.result === 'success' || (scope === 'lc' && sql.result === 'skipped'));
  if (sql.result === 'skipped' && !matrix.length) return;
  const { batch } = jobs.images.outputs;
  verifyBatch(batch, env);
  if (sql.result === 'success') {
    assert.equal(sql.outputs.receipt, imageReceipt(batch, scope), 'Lote SQL sin verificar');
  }
  for (const pair of matrix) {
    assert.equal(jobs.bridge.outputs[pair.slot], imageReceipt(batch, 'both', pair),
      'Lote del puente sin verificar: ' + pair.slot);
  }
}
