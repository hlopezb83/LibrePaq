import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inventory, summary } from './resumen-deuda.mjs';

function env(outputs = {}, bridge = 'success', plan = 'success', gate = 'success') {
  return {
    GITHUB_REPOSITORY: 'ejemplo/erp', GITHUB_RUN_ID: '1400', GITHUB_RUN_ATTEMPT: '2',
    RESULTS: JSON.stringify({
      'quality-gate': { outputs },
      'bridge-plan': { result: plan, outputs: { matrix: 'dato-interno' } },
      bridge: { result: bridge },
      'full-pilot': { result: 'skipped' },
    }),
    BRIDGE_CHECK: gate,
    CI_RESULT: 'success',
  };
}

test('Muestra cobertura real, duración, intento exacto y resultado de la integración', () => {
  const text = summary(env({ coverage_pct: '84.75', coverage_seconds: '127', coverage_state: 'success' }));
  assert.match(text, /84\.75 %/);
  assert.match(text, /2 min 7 s/);
  assert.match(text, /actions\/runs\/1400\/attempts\/2\)/);
  assert.match(text, /Integración contable \| Aprobado/);
  assert.match(text, /Piloto completo \| Omitido/);
  assert.doesNotMatch(text, /dato-interno/);
});

test('Distingue una medición de cero, un paso omitido y la ausencia de resultados', () => {
  const zero = summary(env({ coverage_pct: '0', coverage_seconds: '0', coverage_state: 'failure' }));
  assert.match(zero, /0\.00 %/);
  assert.match(zero, /Paso de cobertura \| Falló/);
  const omitted = summary(env({ coverage_state: 'skipped' }, 'skipped'));
  assert.match(omitted, /Integración contable \| Omitido por alcance/);
  assert.match(omitted, /Paso de cobertura \| Omitido/);
  assert.match(omitted, /Sin medición/);
  assert.doesNotMatch(omitted, /0\.00 %/);
  assert.doesNotMatch(summary({}), /Aprobado|Piloto completo|undefined/);
});

test('Nunca confirma la integración si falla la planificación, la entrega o la verificación', () => {
  for (const args of [
    env({}, 'skipped', 'failure'), env({}, 'failure'), env({}, 'success', 'success', 'failure'),
    env({}, 'cancelled'), env({}, 'skipped', 'success', 'failure'),
  ]) {
    const text = summary({ ...args, CI_RESULT: 'failure' });
    assert.match(text, /Integración contable \| [^\n]+(Falló|Cancelado)/);
    assert.match(text, /CI hasta este paso \| Falló/);
    assert.doesNotMatch(text, /Aprobado|Omitido por alcance/);
  }
});

test('No inserta texto de las salidas ni datos del repositorio sin validar', () => {
  const untrusted = 'privado\n## Alterado';
  const args = env({ coverage_pct: '101', coverage_seconds: untrusted, coverage_state: untrusted });
  const text = summary({ ...args, GITHUB_REPOSITORY: untrusted, CI_RESULT: untrusted });
  assert.doesNotMatch(text, /privado|Alterado|101 %|github.com/);
  assert.doesNotMatch(summary({ RESULTS: untrusted }), /privado|Alterado|Aprobado/);
  assert.match(text, /Sin medición/);
});

test('Añade el informe sin sustituir el resumen de compatibilidad', t => {
  const dir = mkdtempSync(join(tmpdir(), 'resumen-calidad-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'summary.md');
  writeFileSync(path, '## Compatibilidad contable\n');
  const file = fileURLToPath(new URL('./resumen-deuda.mjs', import.meta.url));
  const output = execFileSync(process.execPath, [file], {
    env: { ...process.env, ...env(), GITHUB_STEP_SUMMARY: path }, encoding: 'utf8',
  });
  assert.equal(output, '');
  assert.equal(readFileSync(path, 'utf8'), '## Compatibilidad contable\n' + summary(env()));
});

test('Cuenta claves de la línea base y no el número de líneas o infracciones', () => {
  const rows = inventory({
    'src/a.ts#lines': 120,
    'src/a.ts#exports:old': 1,
    'src/b.ts#types:Usuario': 1,
    'src/b.ts#no-useless-assignment': 4,
    'src/c.ts#@typescript-eslint/no-unused-vars': 2,
  });
  const text = summary({}, rows);
  assert.match(text, /200 líneas \| 378 \| 377 \| 1/);
  assert.match(text, /ESLint \| 21 \| 19 \| 2/);
  assert.match(text, /\*\*Total\*\* \| 770 \| 765 \| 5/);
  assert.match(summary({}, inventory({})), /\*\*Total\*\* \| 770 \| 770 \| 0/);
  assert.throws(() => inventory(null), /inválido/);
  assert.throws(() => inventory({ 'ruta#lines': -1 }), /inválida/);
});
