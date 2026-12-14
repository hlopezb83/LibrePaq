// Comprobación de sólo lectura antes de autorizar el merge de dos PR coordinados.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { companion } from './puente-plan.mjs';
import { gate } from './puente-verify.mjs';
const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','inherit']});
const repos=['jfcaicedoobando-arch/librecarga','hlopezb83/LibrePaq'];
const numbers=process.argv.slice(2);
assert.ok(numbers.length===2&&numbers.every(n=>/^[1-9]\d*$/.test(n)),'Indica los números de PR de LibreCarga y LibrePaq, en ese orden');
const load=()=>repos.map((repo,i)=>JSON.parse(gh('api','repos/'+repo+'/pulls/'+numbers[i])));
const prs=load();
const pair={slot:'paired',lc:prs[0].head.sha,lp:prs[1].head.sha};
for(const [i,repo] of repos.entries()){
  const peer=repos[1-i];
  const pr=prs[i];
  assert.equal(pr.state,'open');
  assert.equal(pr.head.repo.full_name.toLowerCase(),repo.toLowerCase());
  assert.equal(companion(pr.body,peer),Number(numbers[1-i]));
  const runs=JSON.parse(gh('api','repos/'+repo+'/actions/workflows/ci.yml/runs?event=pull_request&head_sha='+pr.head.sha));
  const run=runs.workflow_runs.find(r=>r.pull_requests.some(x=>x.number===pr.number));
  assert.equal(run?.conclusion,'success','CI pendiente o fallido en '+repo);
  assert.equal(run.head_sha,pr.head.sha);
  const stable={...pair,slot:'stable'};
  const branch=pr.base.ref==='codex/puente-contable'?pr.base.ref:'main';
  stable[i===0?'lp':'lc']=gh('api','repos/'+peer+'/commits/'+branch,'--jq','.sha').trim();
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
assert.deepEqual(load().map(p=>[p.state,p.head.sha,p.base.sha]),prs.map(p=>[p.state,p.head.sha,p.base.sha]));
console.log('Compatibilidad vigente para ambos PR.');
