import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { findSource, receipt } from './reuse.mjs';
import { gate } from './puente-verify.mjs';

const head = '1'.repeat(40), base = '2'.repeat(40), peer = '3'.repeat(40), commit = '4'.repeat(40);
const tested = '5'.repeat(40), tree = '6'.repeat(40);
const source = {run:'25', head, tested};
const now = new Date('2027-01-02T06:20:00Z');

function scenario(local = 'lc') {
  const repo = local === 'lc' ? 'jfcaicedoobando-arch/librecarga' : 'hlopezb83/LibrePaq';
  const pair = sha => ({slot:'stable', [local]:sha, [local === 'lc' ? 'lp' : 'lc']:peer});
  const ctx = {repo, commit, parents:[base], tree, plan:[pair(commit)], image:'20270101',
    shards:local === 'lc' ? '2' : '', database:local === 'lc' ? 'true' : ''};
  const event = {ref:'refs/heads/main', before:base, after:commit, forced:false};
  const pr = {number:17, state:'closed', merge_commit_sha:commit, merged_at:'2027-01-02T06:16:01Z',
    head:{ref:'feature', sha:head, repo:{full_name:repo}}, base:{ref:'main', sha:base, repo:{full_name:repo}}};
  const run = {id:25, path:'.github/workflows/ci.yml', run_number:7, run_attempt:1, event:'pull_request',
    head_sha:head, head_branch:'feature', head_repository:{full_name:repo}, status:'completed', conclusion:'success',
    run_started_at:'2027-01-02T06:05:00Z', updated_at:'2027-01-02T06:15:00Z'};
  const runs = {total_count:1, workflow_runs:[run]};
  const record = receipt({...ctx, commit:tested, plan:[pair(head)]},pr,25,tested);
  const file = name => ({name, size_in_bytes:500, expired:false, workflow_run:{id:25, head_sha:head}});
  const proof = {...file('ci-green-' + tested + '.json'), digest:'sha256:' + createHash('sha256').update(record).digest('hex')};
  const unit = ctx.shards ? [1,2].map(n => file('vitest-evidence-' + n + '-attempt-1')) : [file('cobertura-librepaq-25-1')];
  const artifacts = [proof,file('puente-25-stable'),...unit];
  const prs = [pr];
  const get = async (name, path) => {
    assert.equal(name, repo);
    if (path === 'commits/' + commit + '/pulls') return prs;
    if (path === 'actions/workflows/ci.yml/runs?event=pull_request&head_sha=' + head + '&per_page=100') return runs;
    assert.equal(path, 'actions/runs/25/artifacts?per_page=100');
    return {artifacts};
  };
  return {ctx,event,pr,prs,run,runs,artifacts,proof,pair,lookup:() => findSource(ctx,event,get,now)};
}

test('Squash y merge con el mismo árbol admiten el PR de cada ERP, sin alterar su evidencia', async () => {
  for (const local of ['lc','lp']) {
    const {ctx,pair,lookup} = scenario(local);
    assert.deepEqual(await lookup(),source);
    ctx.parents.push(head);
    assert.deepEqual(await lookup(),source);
    const report = {...pair(head), stages:30, tests:Array.from({length:12},(_,i) => 'INT-' + String(i+1).padStart(2,'0'))};
    const verify = (current, evidence) => gate(ctx.plan,current,'success',[evidence],{commit,head});
    verify(ctx.plan,report);
    assert.throws(() => verify([pair(base)],report));
    for (const change of [{...pair(commit)}, {tests:[]}, {stages:29}, {slot:'paired'}]) {
      assert.throws(() => verify(ctx.plan,{...report,...change}));
    }
  }
});

test('Cualquier diferencia, resultado más reciente o evidencia incompleta exige CI completo', async () => {
  for (const change of [
    s => s.event.ref = 'refs/heads/master', s => s.event.forced = true, s => s.prs.push(s.pr),
    s => s.prs.pop(), s => s.pr.merge_commit_sha = head, s => s.pr.base.sha = head,
    s => s.pr.head.repo.full_name = 'externo/fork', s => s.pr.base.ref = 'master', s => s.pr.number++,
    s => s.ctx.parents.push(peer), s => s.ctx.tree = head, s => s.ctx.plan[0].lp = base,
    s => s.ctx.plan.push({...s.pair(commit),slot:'paired'}), s => s.ctx.plan = [],
    s => s.ctx.database = 'false', s => s.ctx.shards = '1', s => s.ctx.image = 'otra',
    s => s.run.head_sha = tree, s => s.run.path = 'otro.yml', s => s.run.run_attempt++,
    s => s.run.event = 'push', s => s.run.status = 'in_progress', s => s.run.conclusion = 'failure',
    s => s.run.run_started_at = '2027-01-02T05:59:59Z', s => s.run.run_started_at = '2027-01-01T23:59:59Z',
    s => s.run.updated_at = '2027-01-02T06:18:00Z', s => s.runs.total_count++,
    s => { s.runs.total_count++; s.runs.workflow_runs.push({...s.run,run_number:8,conclusion:'cancelled'}); },
    s => s.proof.digest = 'incompleto', s => s.proof.expired = true, s => s.proof.workflow_run.id++,
    s => s.artifacts.splice(1,1), s => s.artifacts.pop(),
  ]) {
    const fixture = scenario();
    change(fixture);
    await assert.rejects(fixture.lookup(), String(change));
  }
});

test('El CI sólo usa comprobantes en main y vuelve a comprobarlos al cerrar', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml',import.meta.url),'utf8');
  assert.match(workflow,/if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && github\.run_attempt == '1'/);
  assert.match(workflow,/reuse\.mjs verify\s+node scripts\/ci\/puente-verify\.mjs gate/);
  assert.match(workflow,/if: success\(\) && github\.event_name == 'pull_request'[\s\S]*reuse\.mjs record[\s\S]*archive: false/);
  assert.match(workflow,/Contrato HTTP y movimientos reales entre dos ERP locales\s+if: needs\.bridge-plan\.outputs\.run == ''/);
  assert.match(workflow,/- name: Presupuesto del build integrado\s+run: node scripts\/ci\/output\.mjs/);
  assert.match(workflow,/run-id: \$\{\{ needs\.bridge-plan\.outputs\.run \|\| github\.run_id \}\}/);
});
