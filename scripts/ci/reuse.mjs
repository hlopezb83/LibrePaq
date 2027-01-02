// Un push sólo comparte resultados con su PR interno si las tres copias son idénticas.
// El recibo se publica después de todos los controles. Sólo se consulta su digest en Actions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { api } from './puente-plan.mjs';

const sha = /^[a-f0-9]{40}$/;
const positive = n => Number.isSafeInteger(n) && n > 0;
const day = (date, timeZone) => date.toLocaleDateString('sv-SE', {timeZone});
const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();

function checkout(env) {
  const [commit, tree, ...parents] = git('show','-s','--format=%H %T %P','HEAD').split(' ');
  assert.equal(commit, env.GITHUB_SHA);
  return {commit, tree, parents, repo:env.GITHUB_REPOSITORY, plan:JSON.parse(env.PLAN),
    image:env.ImageVersion, shards:env.SHARDS || '', database:env.DATABASE || ''};
}

export function testedPlan(plan, local, head) {
  assert.match(head, sha);
  if (!plan.length) return [];
  const [pair] = plan;
  assert.equal(plan.length, 1);
  assert.equal(pair.slot, 'stable');
  assert.match(pair.lc, sha);
  assert.match(pair.lp, sha);
  assert.notEqual(pair.lc === local, pair.lp === local);
  return [{slot:'stable', lc:pair.lc === local ? head : pair.lc, lp:pair.lp === local ? head : pair.lp}];
}

export function receipt(ctx, pr, run, tested) {
  const {repo, tree, plan, image, shards, database} = ctx;
  assert.ok(positive(pr.number) && positive(run) && image);
  assert.equal(pr.base.ref, 'main');
  assert.equal(pr.base.repo.full_name, repo);
  assert.equal(pr.head.repo.full_name, repo);
  const base = pr.base.sha, head = pr.head.sha;
  for (const value of [base,head,tree,tested]) assert.match(value, sha);
  const matrix = testedPlan(plan, ctx.commit === tested ? head : ctx.commit, head);
  return JSON.stringify({repo, pr:pr.number, run, tested, base, head, tree, matrix, image, shards, database}) + '\n';
}

function record(env, event) {
  const pr = event.pull_request;
  if (env.GITHUB_EVENT_NAME !== 'pull_request' || env.GITHUB_RUN_ATTEMPT !== '1' ||
      pr.base.ref !== 'main' || pr.head.repo?.full_name !== env.GITHUB_REPOSITORY) return;
  const ctx = checkout(env);
  if (ctx.plan.length > 1 || ctx.parents.length !== 2 || ctx.parents[0] !== pr.base.sha ||
      ctx.parents[1] !== pr.head.sha || git('rev-parse','HEAD^2^{tree}') !== ctx.tree || !ctx.image) {
    console.log('El PR requiere repetir las pruebas en main.');
    return;
  }
  const file = join(env.RUNNER_TEMP, 'ci-green-' + ctx.commit + '.json');
  writeFileSync(file, receipt(ctx, pr, Number(env.GITHUB_RUN_ID), ctx.commit), {flag:'wx'});
  appendFileSync(env.GITHUB_OUTPUT, 'file=' + file + '\n');
}

// La API puede omitir pull_requests en ejecuciones ya integradas. Vincular el número
// y el SHA temporal del PR con el recibo de la ejecución más reciente, nunca una anterior.
export async function findSource(ctx, event, get = api, now = new Date()) {
  const {repo, commit, parents, plan, shards} = ctx;
  assert.equal(event.ref, 'refs/heads/main');
  assert.equal(event.forced, false);
  assert.equal(event.after, commit);
  assert.equal(event.before, parents[0]);
  assert.ok(parents.length === 1 || parents.length === 2);
  const prs = await get(repo, 'commits/' + commit + '/pulls');
  assert.equal(prs.length, 1);
  const [pr] = prs;
  assert.equal(pr.state, 'closed');
  assert.equal(pr.merge_commit_sha, commit);
  assert.equal(pr.base.sha, event.before);
  const head = pr.head.sha;
  assert.match(head, sha);
  if (parents.length === 2) assert.equal(parents[1], head);
  const runs = await get(repo, 'actions/workflows/ci.yml/runs?event=pull_request&head_sha=' + head + '&per_page=100');
  assert.equal(runs.total_count, runs.workflow_runs.length);
  assert.ok(runs.workflow_runs.every(r => positive(r.run_number)));
  const [run] = runs.workflow_runs.sort((a,b) => b.run_number - a.run_number);
  assert.ok(run && positive(run.id) && run.run_attempt === 1, 'Falta el primer intento completo');
  assert.equal(run.path, '.github/workflows/ci.yml');
  assert.equal(run.event, 'pull_request');
  assert.equal(run.head_sha, head);
  assert.equal(run.head_branch, pr.head.ref);
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  const started = new Date(run.run_started_at);
  assert.ok(Date.parse(run.updated_at) <= Date.parse(pr.merged_at) && started <= now && now - started <= 6*3600000);
  for (const tz of ['UTC','America/Mexico_City']) assert.equal(day(started,tz), day(now,tz));
  const {artifacts} = await get(repo, 'actions/runs/' + run.id + '/artifacts?per_page=100');
  const files = artifacts.filter(a => !a.expired && a.size_in_bytes > 0 &&
    a.workflow_run?.id === run.id && a.workflow_run.head_sha === head);
  const proofs = files.filter(a => /^ci-green-[0-9a-f]{40}\.json$/.test(a.name));
  assert.equal(proofs.length, 1, 'Recibo no disponible');
  const tested = proofs[0].name.slice(9,-5);
  const data = receipt(ctx, pr, run.id, tested);
  assert.equal(proofs[0].digest, 'sha256:' + createHash('sha256').update(data).digest('hex'),
    'Cambió la base, el árbol, el entorno o el puente');
  const required = shards ? Array.from({length:Number(shards)}, (_,i) => 'vitest-evidence-' + (i+1) + '-attempt-1')
    : ['cobertura-librepaq-' + run.id + '-1'];
  if (plan.length) required.push('puente-' + run.id + '-stable');
  for (const name of required) assert.equal(files.filter(a => a.name === name).length, 1, 'Falta ' + name);
  return {run:String(run.id), head, tested};
}

async function main(env) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (process.argv[2] === 'record') return record(env, event);
  const checking = process.argv[2] === 'verify';
  if (checking && !env.PR_RUN) return;
  try {
    assert.ok(checking || process.argv[2] === 'plan');
    assert.equal(env.GITHUB_EVENT_NAME, 'push');
    assert.equal(env.GITHUB_REF, 'refs/heads/main');
    if (!checking) assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
    const ctx = checkout(env);
    const source = await findSource(ctx, event);
    if (checking) {
      assert.deepEqual(source, {run:env.PR_RUN, head:env.PR_HEAD, tested:env.PR_TESTED});
      const url = 'https://github.com/' + ctx.repo + '/actions/runs/' + source.run;
      appendFileSync(env.GITHUB_STEP_SUMMARY, '## Resultados del PR comprobados en main\n\n' +
        '[Pruebas unitarias, SQL y puente según alcance](' + url + ') · árbol Git ' + ctx.tree + '\n');
    } else {
      for (const [key,value] of Object.entries(source)) appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n');
    }
  } catch (error) {
    if (checking) throw error;
    console.log('CI completo en main.', error.message);
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.env);
