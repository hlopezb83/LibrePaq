import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import ts from './tools/node_modules/typescript/lib/typescript.js';
import { parseLcov, production } from './line-coverage.mjs';

// El mismo denominador para archivos cargados y ausentes. No se importa código de la aplicación.
// Cada línea que emite instrucciones cuenta una vez, independientemente de la cantidad de segmentos TS.
export function executable(file, source) {
  const output = ts.transpileModule(source, { fileName: file, compilerOptions: {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
    removeComments: true, sourceMap: true,
  } });
  assert.ok(output.sourceMapText, 'Mapa ausente en '+file);
  const map = new SourceMap(JSON.parse(output.sourceMapText));
  const lines = new Set();
  for (const [i, line] of output.outputText.split('\n').entries()) {
    if (/^\s*(?:$|\/\/|import\b|export\s*\{|[{}\[\]();,]+$)/.test(line)) continue;
    const mapped = map.findEntry(i, line.length - 1);
    if (mapped.generatedLine === i && Number.isInteger(mapped.originalLine)) lines.add(mapped.originalLine + 1);
  }
  return lines;
}

export function inventory(files, stats, read = file => readFileSync(file, 'utf8')) {
  const rows = [];
  let total = 0, covered = 0;
  for (const file of files.filter(production)) {
    const lines = executable(file, read(file));
    const hits = stats.get(file);
    const ok = [...lines].filter(n => hits?.get(n)).length;
    covered += ok;
    total += lines.size;
    const status = !lines.size ? 'sin instrucciones' : hits?.size ? 'medido' : 'ausente';
    rows.push({ file, status, lines: lines.size, covered: ok });
  }
  assert.ok(total, 'Inventario productivo vacío');
  return { covered, total, percent: 100 * covered / total, rows };
}

export function validate(percent, floor, prior) {
  assert.ok(Number.isFinite(floor) && floor >= prior && floor <= 100, 'El umbral no puede bajar');
  assert.ok(percent >= floor, 'Cobertura corregida '+percent.toFixed(3)+' % por debajo de '+floor+' %');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64e6 });
  const files = git('ls-files', '-z', '--', 'src').split('\0');
  const stats = parseLcov(readFileSync('reports/coverage/lcov.info', 'utf8'));
  const report = inventory(files, stats);
  const count = status => report.rows.filter(r => r.status === status).length;
  const path = 'scripts/ci/executable-floor.txt';
  const floor = Number(readFileSync(path, 'utf8'));
  const base = process.env.BASE_SHA;
  let prior = 58.35;
  if (base && !/^0+$/.test(base)) {
    assert.match(base, /^[0-9a-f]{40}$/);
    if (git('ls-tree', '--name-only', base, '--', path).trim()) {
      prior = Math.max(prior, Number(git('show', base+':'+path)));
    }
  }
  const next = [70,75,80,85].find(value => report.percent < value);
  const summary = [
    '### Cobertura corregida de LibrePaq',
    report.covered+' / '+report.total+' líneas ejecutables ('+report.percent.toFixed(2)+' %). Mínimo '+floor+' %.',
    count('medido')+' archivos instrumentados, '+count('ausente')+' ejecutables sin medir incluidos con cero aciertos y '+
      count('sin instrucciones')+' sin instrucciones.',
    next ? 'Siguiente objetivo '+next+' %.' : 'Objetivo del 85 % alcanzado.',
  ].join('\n\n');
  console.log(summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'coverage_pct='+report.percent.toFixed(2)+'\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary+'\n');
  writeFileSync('reports/coverage/inventory.json', JSON.stringify({ ...report, floor, prior }, null, 2));
  validate(report.percent, floor, prior);
}
