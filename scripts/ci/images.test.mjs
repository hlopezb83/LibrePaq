import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import { diagnosis, pullImage, pullImages } from './pull-image.mjs';
import { imageBatch, imageReceipt, pin, selection, verifyBatch, verifyImageJobs } from './image-lock.mjs';

const repo = 'hlopezb83/LibrePaq';
const image = selection('lc').storage;
const { id, origin, mirror, digest } = pin(image, repo);
const missing = { status:1, stderr:'No such image' };
const ok = { status:0, stdout:id };
const busy = { status:1, stderr:'toomanyrequests: Rate exceeded token=PRIVATE' };
function mock(results) {
  const pulls = [], tags = [], delays = [];
  let present = false;
  const run = (cmd, args) => {
    assert.equal(cmd, 'docker');
    if (args[0] === 'image') return args.at(-1) === image && !present ? missing : ok;
    if (args[0] === 'tag') {
      tags.push(args.slice(1));
      present = true;
      return ok;
    }
    assert.deepEqual(args.slice(0,-1), ['pull','--quiet','--platform','linux/amd64']);
    pulls.push(args.at(-1));
    return results.shift() ?? busy;
  };
  return { pulls, tags, delays, act: options => pullImage(image, run, ms=>delays.push(ms), { repo, ...options }) };
}

test('Sólo imágenes fijadas y sin duplicados', async () => {
  assert.equal(Object.keys(selection('sql')).length, 1);
  assert.equal(Object.keys(selection('lc')).length, 4);
  const images = selection('both');
  assert.deepEqual(Object.values(images).slice(0, 1), [selection('sql').db], 'El primer archivo contiene PostgreSQL');
  const seen = [];
  await pullImages({ ...images, another:images.db }, tag=>seen.push(pin(tag).id));
  assert.equal(seen.length, 6);
  assert.equal(new Set(seen).size, 6);
  assert.throws(()=>selection('constructor'));
  for (const tag of ['bookworm','bookworm-slim']) pin('node:26.13.0-'+tag);
  for (const tag of ['otro:latest','node:26.13.0-bookworm-slim-extra','constructor']) {
    await assert.rejects(pullImage(tag, ()=>assert.fail()), /SHA-256/);
  }
  assert.equal(pin(image, 'fork/LibrePaq').mirror, null);
  assert.match(mirror, /^ghcr\.io\/hlopezb83\/librepaq-ci@sha256:/);
  assert.match(pin(image, 'jfcaicedoobando-arch/librecarga').mirror, /^ghcr\.io\/jfcaicedoobando-arch\/librecarga-ci@/);
});

test('GHCR y origen usan el mismo manifiesto y comprueban la etiqueta final', async () => {
  for (const error of [null, '403', 'manifest unknown', '429', 'i/o timeout']) {
    const m = mock(error ? [{status:1, stderr:error}, ok] : [ok]);
    await m.act();
    assert.deepEqual(m.pulls, error ? [mirror, origin] : [mirror]);
    assert.ok(m.pulls.every(ref=>ref.endsWith('@'+digest)));
    assert.deepEqual(m.tags, [[m.pulls.at(-1), image]]);
  }
  const strict = mock([missing]);
  await assert.rejects(strict.act({mirrorOnly:true}));
  assert.deepEqual(strict.pulls, [mirror]);
});

test('Reintentos acotados sin secretos ni repetición ante fallo permanente', async () => {
  const m = mock([busy, busy, ok]);
  await m.act();
  assert.deepEqual(m.pulls,[mirror,origin,origin]);
  assert.equal(m.delays.length,1);
  const failed = mock([]);
  await assert.rejects(failed.act({repo:''}), e=>/HTTP 429/.test(e.message) && !/PRIVATE/.test(e.message));
  assert.equal(failed.pulls.length,5);
  assert.equal(failed.delays.length,4);
  const absent = mock([missing,{status:1,stderr:'manifest unknown'}]);
  await assert.rejects(absent.act(), /manifiesto ausente/);
  assert.equal(absent.delays.length,0);
  assert.equal(diagnosis({stderr:'503 Service Unavailable'}),'HTTP 503');
  assert.equal(diagnosis({timeout:true}),'timeout');
});

test('Fallo cerrado ante corrupción del espejo, la caché o el lote descargado', async () => {
  const m = mock([{status:1,stderr:'digest mismatch'}]);
  await assert.rejects(m.act(),/integridad/);
  assert.deepEqual(m.pulls,[mirror]);
  const offline = mock([]);
  await assert.rejects(offline.act({offline:true}),/Falta la imagen/);
  assert.deepEqual(offline.pulls,[]);
  await pullImage(image, (_,args)=>{ assert.equal(args[0],'image'); return ok; });
  for (const responses of [[{status:0,stdout:'otro'}], [missing,ok,{status:0,stdout:'otro'}]]) {
    await assert.rejects(pullImage(image,()=>responses.shift()),/ID inesperado/);
  }
});

test('Las seis imágenes se descargan una vez, como máximo dos simultáneas', async () => {
  const images = selection('both');
  const seen = [];
  let active = 0, peak = 0;
  await pullImages(images, async image => {
    seen.push(image);
    peak = Math.max(peak, ++active);
    await tick();
    active--;
  });
  assert.equal(peak, 2);
  assert.deepEqual(seen.slice(0, 2), [images.db, images.storage]);
  assert.deepEqual(seen.sort(), Object.values(images).sort());
  let settled = false;
  await assert.rejects(pullImages(images, async image => {
    if (image === images.db) throw Error('fallo de Docker');
    await tick();
    settled = true;
  }), /fallo de Docker/);
  assert.equal(settled, true);
});

const env = { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: '52', GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: 'a'.repeat(40) };
const batch = imageBatch(env);
const stable = { slot:'stable', lc:'b'.repeat(40), lp:'c'.repeat(40) };
const paired = { slot:'paired', lc:stable.lc, lp:'d'.repeat(40) };

test('Una revisión, una ejecución y un intento de preparación por lote', () => {
  verifyBatch(batch, env);
  // Repetir sólo trabajos fallidos puede conservar el lote anterior del mismo run.
  verifyBatch(batch, { ...env, GITHUB_RUN_ATTEMPT:'3' });
  for (const change of [
    { GITHUB_REPOSITORY:'fork/LibrePaq' }, { GITHUB_RUN_ID:'53' },
    { GITHUB_RUN_ATTEMPT:'1' }, { GITHUB_SHA:stable.lc },
  ]) assert.throws(()=>verifyBatch(batch, { ...env, ...change }));
  for (const invalid of [undefined, '', batch.slice(2), '1.' + batch.slice(2)]) {
    assert.throws(()=>verifyBatch(invalid, env));
  }
});

test('El cierre exige cada comprobante SQL y del puente para su pareja exacta', () => {
  const jobs = {
    images:{ outputs:{ batch } },
    'bridge-plan':{ outputs:{ matrix: JSON.stringify([stable, paired]) } },
    bridge:{ outputs:{ stable:imageReceipt(batch,'both',stable), paired:imageReceipt(batch,'both',paired) } },
    database:{ result:'success', outputs:{ receipt:imageReceipt(batch,'lc') } },
    'librecarga-sql':{ result:'success', outputs:{ receipt:imageReceipt(batch,'sql') } },
  };
  const check = (scope='lc')=>verifyImageJobs(jobs, scope, env);
  check();
  check('sql');
  const { stable: valid } = jobs.bridge.outputs;
  const earlier = imageBatch(env, '1');
  for (const bad of [undefined, jobs.bridge.outputs.paired, imageReceipt(earlier,'both',stable),
    imageReceipt(batch,'both',{ ...stable, lp:paired.lp })]) {
    jobs.bridge.outputs.stable = bad;
    assert.throws(()=>check(), /puente/);
  }
  jobs.bridge.outputs.stable = valid;
  jobs['bridge-plan'].outputs.matrix = JSON.stringify([stable, stable]);
  assert.throws(()=>check(), /duplicado/);
  jobs['bridge-plan'].outputs.matrix = '[]';
  delete jobs.bridge;
  check('sql');
  jobs.database.outputs.receipt = jobs['librecarga-sql'].outputs.receipt;
  assert.throws(()=>check(), /SQL/);
  jobs.database.result = 'skipped';
  delete jobs.images;
  check();
});

test('El puente espera la descarga y comprueba identidades antes de ejecutar los ERP', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const bridge = ci.split('\n  bridge:')[1].split('\n  result:')[0];
  assert.match(bridge, /path: control[^]*\*prepare-images[^]*path: LibreCarga[^]*path: LibrePaq[^]*\*setup-deno\s+- \*setup-bun\s+- \*wait-images/);
  assert.match(bridge, /\*wait-images[^]*pull-image\.mjs offline both[^]*bun install[^]*bun-version-file: LibreCarga\/\.bun-version/);
  assert.match(bridge, /install chromium --only-shell\s+node .+chromium\.launch/);
  assert.doesNotMatch(ci, /docker (save|load)|packages: write/);
  assert.match(ci, /head\.repo\.full_name == github\.repository\) && github\.token \|\| ''/);
  assert.match(ci, /node scripts\/ci\/result\.mjs\s+node scripts\/ci\/pull-image\.mjs check (lc|sql)/);
});
