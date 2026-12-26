import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Descriptores linux/amd64. Docker conserva el ID de configuración incluso tras save/load.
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
