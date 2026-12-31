import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { imageBatch, imageReceipt, pin, selection, verifyBatch, verifyImageJobs } from './image-lock.mjs';

function runDocker(command, args, options) {
  return new Promise(resolve => {
    execFile(command, args, options, (error, stdout, stderr) => {
      resolve({ status: error ? error.code ?? 1 : 0, stdout, stderr, timeout: error?.killed });
    });
  });
}

export function diagnosis(result) {
  const text = (result.stderr || '') + (result.stdout || '');
  if (result.timeout || /timed? ?out|deadline exceeded/i.test(text)) return 'timeout';
  if (/toomanyrequests|rate exceeded|too many requests|\b429\b/i.test(text)) return 'HTTP 429';
  const code = text.match(/\b(401|403|404|5\d\d)\b/);
  if (code) return 'HTTP ' + code[1];
  if (/unauthorized|denied/i.test(text)) return 'acceso denegado';
  if (/manifest unknown|not found/i.test(text)) return 'manifiesto ausente';
  if (/connection reset|unexpected EOF/i.test(text)) return 'conexión interrumpida';
  if (/no such host/i.test(text)) return 'DNS';
  if (/digest mismatch|verification failed|checksum/i.test(text)) return 'integridad';
  return 'error de Docker';
}

export async function pullImages(images, pull = pullImage) {
  const { db, storage, ...rest } = images;
  const pending = [...new Set([db, storage, ...Object.values(rest)].filter(x => x !== undefined))];
  async function worker() {
    while (pending.length) {
      try { await pull(pending.shift()); }
      catch (error) { pending.length = 0; throw error; }
    }
  }
  const results = await Promise.allSettled([worker(), worker()]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

// Sólo se reintenta el pull. No registrar la respuesta cruda ni sus URL firmadas.
export async function pullImage(tag, run = runDocker, wait = sleep, options = {}) {
  const { origin, id, mirror } = pin(tag, options.repo);
  const docker = (...args) => run('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 180000 });
  async function verified(ref) {
    const result = await docker('image', 'inspect', '--format', '{{.Id}}', ref);
    if (result.status !== 0) return false;
    assert.equal(result.stdout.trim(), id, 'ID inesperado en ' + ref);
    return true;
  }
  if (!options.mirrorOnly && await verified(tag)) {
    console.log('Imagen local verificada', tag);
    return;
  }
  assert.ok(!options.offline, 'Falta la imagen del lote ' + tag);
  if (options.mirrorOnly) assert.ok(mirror, 'Espejo no configurado');
  const sources = options.mirrorOnly ? [mirror] : [mirror, origin].filter(Boolean);
  for (const ref of sources) {
    const name = ref.split('/')[0];
    for (let attempt = 1; ; attempt++) {
      const result = await docker('pull', '--quiet', '--platform', 'linux/amd64', ref);
      if (result.status === 0) {
        assert.ok(await verified(ref), 'No se pudo verificar ' + ref);
        assert.equal((await docker('tag', ref, tag)).status, 0, 'Error etiquetando ' + tag);
        assert.ok(await verified(tag), 'Etiqueta ausente ' + tag);
        console.log('Imagen verificada', name, tag);
        return;
      }
      const reason = diagnosis(result);
      const message = [name, tag, 'intento', attempt, reason].join(' ');
      if (reason === 'integridad') throw Error(message);
      if (ref !== origin && !options.mirrorOnly) {
        console.warn(message, '→ usando origen fijado');
        break;
      }
      if (attempt >= 5 || !/^(HTTP (429|5\d\d)|timeout|conexión interrumpida|DNS)$/.test(reason)) throw Error(message);
      const delay = 5000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 5000);
      console.warn(message, 'reintento en', delay, 'ms');
      await wait(delay);
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mode, scope] = process.argv.slice(2);
  const env = process.env;
  const output = (key, value) => appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n');
  if (mode === 'batch') {
    output('batch', imageBatch());
  } else if (mode === 'check') {
    verifyImageJobs(JSON.parse(env.RESULTS), scope);
  } else if (mode) {
    const images = selection(scope);
    if (mode === 'list') console.log(Object.values(images).join('\n'));
    else {
      assert.ok(['prepare','offline','mirror'].includes(mode) && process.env.GITHUB_ACTIONS === 'true');
      assert.ok(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT, 'Se necesita el Docker local del runner');
      if (mode === 'offline' || env.IMAGE_BATCH !== undefined) {
        verifyBatch(env.IMAGE_BATCH);
      }
      await pullImages(images, tag => pullImage(tag, runDocker, sleep, {
        offline: mode === 'offline', mirrorOnly: mode === 'mirror',
      }));
      if (mode === 'offline') {
        const pair = { slot: env.SLOT, lc: env.LC_SHA, lp: env.LP_SHA };
        output(scope === 'both' ? pair.slot : 'receipt', imageReceipt(env.IMAGE_BATCH, scope, pair));
      }
    }
  } else {
    // El laboratorio del otro ERP puede usar una revisión anterior.
    const { assertLocalDocker } = await import(pathToFileURL(resolve('scripts/puente/local-docker.mjs')));
    assertLocalDocker();
    const { images } = await import(pathToFileURL(resolve('scripts/puente/local-config.mjs')));
    assert.ok(Object.keys(images).length >= 5);
    await pullImages(images);
  }
}
