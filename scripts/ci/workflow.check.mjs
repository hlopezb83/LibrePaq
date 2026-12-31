import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

function check(script, options) {
  const file = fileURLToPath(new URL(script, import.meta.url));
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  return result.status;
}

test('CI exige todos los controles obligatorios, incluso si el puente se omite por alcance', () => {
  const required = ['deno-edge-check', 'images', 'librecarga-sql', 'quality-gate', 'quality-policy', 'secrets', 'bridge-plan'];
  const jobs = Object.fromEntries(required.map(name => [name, { result: 'success' }]));
  const run = overrides => check('result.mjs', {
    env: { ...process.env, RESULTS: JSON.stringify({ ...jobs, bridge: { result: 'skipped' }, ...overrides }) },
  });
  assert.equal(run({}), 0);
  for (const name of required) assert.equal(run({ [name]: undefined }), 1, name);
  for (const result of ['failure', 'cancelled', 'skipped']) assert.equal(run({ images: { result } }), 1);
});

test('Distribución exige HTML y recursos sin mapas y respeta ambos límites en bytes', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'lp-dist-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dist = join(cwd, 'dist');
  const assets = join(dist, 'assets');
  mkdirSync(assets, { recursive: true });
  const run = () => check('output.mjs', { cwd });
  const css = join(assets, 'styles.css');
  const html = join(dist, 'index.html');
  writeFileSync(html, '');
  assert.equal(run(), 1);
  rmSync(html);
  writeFileSync(css, '');
  assert.equal(run(), 1);
  writeFileSync(html, '');
  for (let i = 0; i < 9; i++) writeFileSync(join(assets, i + '.js'), Buffer.alloc(520_000));
  truncateSync(css, 320_000);
  assert.equal(run(), 0);
  truncateSync(css, 320_001);
  assert.equal(run(), 1);
  truncateSync(css, 0);
  truncateSync(join(assets, '0.js'), 520_001);
  assert.equal(run(), 1);
  truncateSync(join(assets, '0.js'), 520_000);
  assert.equal(run(), 0);
  writeFileSync(join(assets, '0.js.map'), '');
  assert.equal(run(), 1);
});
