import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const erp = 'LibrePaq';
const reference = '823f76e7be2d';
const qualityJob = 'quality-gate';
const coverageLabel = 'Cobertura ejecutable';

// Auditoría inicial de quality-baseline.json. Cada clave representa una relación
// archivo/regla o archivo/símbolo. El valor puede contar varias incidencias.
const categories = {
  lines: ['Archivos con más de 200 líneas', 378],
  exports: ['Exportaciones sin uso', 186],
  types: ['Tipos sin uso', 177],
  lint: ['ESLint', 21],
  duplicates: ['Exportaciones duplicadas', 4],
  files: ['Archivos sin uso', 2],
  devDependencies: ['Dependencias de desarrollo sin uso', 1],
  unlisted: ['Dependencias sin declarar', 1],
};

export function inventory(data = JSON.parse(readFileSync(new URL('./quality-baseline.json', import.meta.url), 'utf8'))) {
  if (!data || Array.isArray(data) || typeof data !== 'object') throw Error('Inventario inválido');
  const counts = new Map();
  for (const [key, count] of Object.entries(data)) {
    const pos = key.indexOf('#');
    if (pos < 1 || !Number.isSafeInteger(count) || count < 1) throw Error('Entrada de inventario inválida');
    const rule = key.slice(pos + 1).split(':')[0];
    const category = Object.hasOwn(categories, rule) ? rule : 'lint';
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return Object.entries(categories).map(([key, [label, initial]]) => [label, initial, counts.get(key) ?? 0]);
}

const note = 'Se cuenta una entrada por archivo y regla o símbolo. Varias incidencias de la misma clave cuentan una vez.';

function totals(rows) {
  const sums = [0, 0];
  for (const [, before, now] of rows) {
    if (!Number.isSafeInteger(now) || now < 0) throw Error('Conteo inválido');
    sums[0] += before;
    sums[1] += now;
  }
  return [...rows, ['**Total**', ...sums]].map(([label, before, now]) =>
    '| ' + [label, before, Math.max(0, before - now), now].join(' | ') + ' |');
}

const states = new Map([
  ['success', 'Aprobado'], ['failure', 'Falló'], ['cancelled', 'Cancelado'], ['skipped', 'Omitido'],
]);
const state = value => states.get(value) ?? 'Sin dato';

function bridge(jobs, gate) {
  const plan = jobs['bridge-plan']?.result;
  const run = jobs.bridge?.result;
  if (plan !== 'success') return 'Plan · ' + state(plan);
  if (run === 'failure' || run === 'cancelled') return 'Pruebas · ' + state(run);
  if (gate !== 'success') return 'Verificación · ' + state(gate);
  return run === 'skipped' ? 'Omitido por alcance' : state(run);
}

function coverage(job) {
  const { coverage_pct: pct, coverage_seconds: seconds, coverage_state: status } = job?.outputs ?? {};
  const value = typeof pct === 'string' && /^\d{1,3}(?:\.\d{1,4})?$/.test(pct) && Number(pct) <= 100
    ? Number(pct).toFixed(2) + ' %' : 'Sin medición';
  const time = typeof seconds === 'string' && /^\d{1,6}$/.test(seconds) ? Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s' : 'Sin dato';
  return [
    '| ' + coverageLabel + ' | ' + value + ' |',
    '| Paso de cobertura | ' + state(status) + ' |',
    '| Duración del paso de cobertura | ' + time + ' |',
  ];
}

// needs no contiene tiempos de ejecución. Enlazamos al intento exacto de Actions
// para consultar la duración de cada trabajo sin pedir permisos de lectura.
function timing(env) {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt } = env;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\d+$/.test(id) || !/^\d+$/.test(attempt)) return '';
  return '[Tiempos y resultados por trabajo](https://github.com/' + repo + '/actions/runs/' + id + '/attempts/' + attempt + ')';
}

export function summary(env, rows = inventory()) {
  let jobs;
  try { jobs = JSON.parse(env.RESULTS || '{}') ?? {}; }
  catch { jobs = {}; } // El texto crudo de una salida nunca debe llegar al log.
  return [
    '## Calidad acumulada de ' + erp,
    '',
    'Inventario versionado desde `' + reference + '`. ' + note,
    '',
    '| Categoría | Inicial | Eliminada | Restante |',
    '|---|---:|---:|---:|',
    ...totals(rows),
    '',
    '| Control | Resultado |',
    '|---|---|',
    '| CI hasta este paso | ' + state(env.CI_RESULT) + ' |',
    ...coverage(jobs[qualityJob]),
    '| Integración contable | ' + bridge(jobs, env.BRIDGE_CHECK) + ' |',
    ...(jobs['full-pilot'] ? ['| Piloto completo | ' + state(jobs['full-pilot'].result) + ' |'] : []),
    '',
    timing(env),
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = summary(process.env);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  else console.log(report);
}
