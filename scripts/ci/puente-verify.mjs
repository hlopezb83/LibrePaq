import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { testedPlan } from './reuse.mjs';
import { fromEvent } from './puente-plan.mjs';

const read = name => JSON.parse(readFileSync(name, 'utf8'));
const ids = Array.from({length:12}, (_,i) => 'INT-'+String(i+1).padStart(2,'0'));
// Dos eventos del mismo PR pueden compartir created_at y llegar en cualquier orden.
// La ejecución más reciente manda, aunque esté en cola o haya sido cancelada.
export function latestSuccessfulRun(runs, pr, repo) {
  const candidates = runs.filter(run =>
    run.head_sha === pr.head.sha && run.pull_requests.some(p => p.number === pr.number));
  for (const run of candidates) {
    assert.ok(Number.isSafeInteger(run.run_number) && run.run_number > 0);
    assert.ok(Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0);
  }
  const [latest] = candidates.sort((a,b) =>
    b.run_number - a.run_number || b.run_attempt - a.run_attempt);
  assert.ok(latest?.status === 'completed' && latest.conclusion === 'success',
    'CI pendiente o fallido en ' + repo);
  return latest;
}

export function validate(report, pair, expected) {
  const {lc,lp,slot} = pair;
  assert.equal(report.estado,'aprobado');
  assert.equal(report.commits.libreCarga,lc);
  assert.equal(report.commits.librePaq,lp);
  assert.equal(report.etapas.length,30);
  assert.deepEqual(report.etapas.map(e=>e.nombre),expected);
  for (const step of report.etapas) {
    assert.equal(step.estado,'aprobado');
    assert.equal(step.codigo,0);
  }
  return {lc,lp,slot,tests:ids,stages:report.etapas.length};
}

export function gate(matrix, current, status, reports, source) {
  assert.deepEqual(matrix,current,'Las revisiones cambiaron. Repite el CI.');
  assert.equal(status, matrix.length?'success':'skipped');
  assert.equal(reports.length,matrix.length);
  const tested = source ? testedPlan(matrix, source.commit, source.head) : matrix;
  tested.forEach(({slot,lc,lp},i)=>{
    assert.ok(['stable','paired'].includes(slot));
    assert.deepEqual(reports[i],{slot,lc,lp,tests:ids,stages:30});
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const env=process.env;
  if(process.argv[2]==='report'){
    const {checks}=await import(pathToFileURL(resolve('scripts/puente/local-evidence.mjs')));
    const data=validate(read('evidencia-puente/resultado.json'),
      {lc:env.LC_SHA,lp:env.LP_SHA,slot:env.SLOT},checks(false).map(([name])=>name));
    const ui=read('test-results/puente-browser/resultado.json');
    assert.deepEqual(ui.commits,{libreCarga:data.lc,librePaq:data.lp});
    assert.equal(ui.estado,'aprobado');
    assert.equal(ui.polizasDespues-ui.polizasAntes,2);
    assert.deepEqual(ui.pruebas.map(p=>p.nombre),['link','foreign','foreign','isolation','reconcile']);
    assert.ok(ui.pruebas.every(p=>p.estado==='aprobado'));
    writeFileSync('evidencia-puente/'+data.slot+'.json',JSON.stringify(data)+'\n');
  }else{
    assert.equal(process.argv[2],'gate');
    assert.equal(env.PLAN_RESULT,'success');
    const matrix=JSON.parse(env.PLAN);
    const current=await fromEvent();
    const source=env.PR_RUN ? {commit:env.GITHUB_SHA, head:env.PR_HEAD} : null;
    gate(matrix,current,env.BRIDGE_RESULT,current.map(({slot})=>read('reports/bridge/'+slot+'.json')),source);
    const summary=current.length?current.map(r=>r.slot+' · LC '+r.lc+' · LP '+r.lp+' · 30 etapas, INT-01 a INT-12').join('\n\n'):'Cambio sin impacto en el puente.';
    appendFileSync(env.GITHUB_STEP_SUMMARY,'## Compatibilidad contable\n\n'+summary+'\n');
  }
}
