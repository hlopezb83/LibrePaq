// Comprobación de sólo lectura antes de autorizar el merge de dos PR coordinados.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { companion, stableRevision } from './puente-plan.mjs';
import { gate, latestSuccessfulRun } from './puente-verify.mjs';
const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','inherit']});
const repos=['jfcaicedoobando-arch/librecarga','hlopezb83/LibrePaq'];
const numbers=process.argv.slice(2);
assert.ok(numbers.length===2&&numbers.every(n=>/^[1-9]\d*$/.test(n)),'Indica los números de PR de LibreCarga y LibrePaq, en ese orden');
const load=()=>repos.map((repo,i)=>JSON.parse(gh('api','repos/'+repo+'/pulls/'+numbers[i])));
const prs=load();
const currentRun = (repo,pr) => {
  const path='repos/'+repo+'/actions/workflows/ci.yml/runs?event=pull_request&per_page=100&head_sha='+pr.head.sha;
  return latestSuccessfulRun(JSON.parse(gh('api',path)).workflow_runs,pr,repo);
};
const checked=[];
const pair={slot:'paired',lc:prs[0].head.sha,lp:prs[1].head.sha};
for(const [i,repo] of repos.entries()){
  const peer=repos[1-i];
  const pr=prs[i];
  assert.equal(pr.state,'open');
  assert.equal(pr.base.ref,'main');
  assert.equal(pr.head.repo.full_name.toLowerCase(),repo.toLowerCase());
  assert.equal(companion(pr.body,peer),Number(numbers[1-i]));
  const run=currentRun(repo,pr);
  checked.push([run.id,run.run_attempt]);
  const stable={...pair,slot:'stable'};
  stable[i===0?'lp':'lc']=await stableRevision(i===0?'lc':'lp',
    async(name,path)=>JSON.parse(gh('api','repos/'+name+'/'+path)));
  const dir=mkdtempSync(join(tmpdir(),'puente-check-'));
  try{
    const plan=[stable,pair];
    const reports=plan.map(({slot})=>{
      gh('run','download',String(run.id),'--repo',repo,'-n','puente-'+run.id+'-'+slot,'-D',dir);
      return JSON.parse(readFileSync(join(dir,slot+'.json'),'utf8'));
    });
    gate(plan,plan,'success',reports);
  }finally{rmSync(dir,{recursive:true,force:true})}
  console.log(repo,pr.head.sha,run.html_url);
}
assert.deepEqual(repos.map((repo,i)=>{
  const run=currentRun(repo,prs[i]);
  return [run.id,run.run_attempt];
}),checked,'El CI cambió durante la validación. Vuelve a comprobar los acuses.');
assert.deepEqual(load().map(p=>[p.state,p.head.sha,p.base.sha]),prs.map(p=>[p.state,p.head.sha,p.base.sha]));
console.log('Compatibilidad vigente para ambos PR.');
