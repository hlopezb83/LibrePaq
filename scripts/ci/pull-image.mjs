import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

// Sólo reintentar la adquisición de imágenes. Un error en las pruebas nunca pasa por aquí.
export async function pullImage(image, run = spawnSync, wait = sleep) {
  assert.match(image, /^(?:public\.ecr\.aws\/supabase\/[a-z0-9-]+:v?\d+(?:\.\d+)+|node:26\.13\.0-bookworm)$/);
  for (let attempt = 0; ; attempt++) {
    const result = run('docker', ['pull', '--quiet', image], { encoding: 'utf8', windowsHide: true, timeout: 180000 });
    if (result.error) throw result.error;
    if (result.status === 0) {
      console.log('Imagen lista', image);
      return;
    }
    const reason = (result.stderr || '') + (result.stdout || '');
    if (attempt >= 4 || !/toomanyrequests|rate exceeded|too many requests|\b(?:429|502|503|504)\b|connection reset by peer|i\/o timeout/i.test(reason)) {
      throw Error('Falló la descarga de ' + image + ' (docker pull, estado ' + result.status + ')');
    }
    const delay = 5000 * 2 ** attempt + Math.floor(Math.random() * 5000);
    console.warn('Registro ocupado. Reintento', attempt + 1, 'en', delay, 'ms para', image);
    await wait(delay);
  }
}

// En el arranque también se prueba la revisión anterior del laboratorio.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { assertLocalDocker } = await import(pathToFileURL(resolve('scripts/puente/local-docker.mjs')));
  assertLocalDocker();
  const { images } = await import(pathToFileURL(resolve('scripts/puente/local-config.mjs')));
  assert.ok(Object.keys(images).length >= 5);
  for (const image of Object.values(images)) await pullImage(image);
}
