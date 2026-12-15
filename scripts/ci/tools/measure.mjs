import { createHash } from 'node:crypto';
import { ESLint } from 'eslint';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { relative } from 'node:path';
import assert from 'node:assert/strict';
const slash = text => text.replaceAll('\\','/');
const debt = new Map();
function add(key, n=1){debt.set(key,(debt.get(key)??0)+n)}
const lint = new ESLint({overrideConfigFile:'scripts/ci/tools/eslint.config.mjs'});
const result=await lint.lintFiles(['src']);
assert.ok(result.length>0);
for(const file of result){
  const name=slash(relative(process.cwd(),file.filePath));
  const excess=readFileSync(file.filePath,'utf8').trimEnd().split('\n').length-200;
  if(excess>0)add(name+'#lines',excess);
  for(const issue of file.messages){
    if(issue.fatal||!issue.ruleId)throw Error(name+' '+issue.message);
    add(name+'#'+issue.ruleId);
  }
}
const run=spawnSync(process.execPath,['scripts/ci/tools/node_modules/knip/bin/knip.js','--reporter','json','--no-progress','--no-config-hints'],{encoding:'utf8',maxBuffer:20e6});
if(run.status!==0&&run.status!==1)throw Error(run.stderr);
if(!run.stdout.trim())throw Error(run.stderr||'No hubo informe de Knip');
const report=JSON.parse(run.stdout);
assert.ok(Array.isArray(report.issues));

for(const {file,...categories} of report.issues)for(const [kind,items] of Object.entries(categories)){
  for(const item of items)add(slash(file)+'#'+kind+':'+item.name);
}
const path='scripts/ci/quality-baseline.json';
const sorted=Object.fromEntries([...debt.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0));
if(process.argv.includes('--baseline')){
  assert.ok(!process.env.CI,'En CI no se puede generar una línea base');
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),'5ae4505b40c87fc0c9bbf19d0e8ebfc9b6301e65');
  writeFileSync(path,JSON.stringify(sorted,null,2)+'\n');
}else{
  const allowed=JSON.parse(readFileSync(path));
  if(process.env.BASE_SHA&&/^[0-9a-f]{40}$/.test(process.env.BASE_SHA)){
    const old=spawnSync('git',['show',process.env.BASE_SHA+':'+path],{encoding:'utf8'});
    if(old.status===0){
      const prior=JSON.parse(old.stdout);
      for(const [key,value] of Object.entries(allowed))assert.ok(value<=(prior[key]??0),'Deuda añadida '+key);
    }else{
      // La primera incorporación puede llegar a la rama del puente o directamente a main.
      execFileSync('git',['cat-file','-e',process.env.BASE_SHA+'^{commit}']);
      const digest=createHash('sha256').update(readFileSync(path,'utf8').replaceAll('\r','')).digest('hex');
      if(Object.keys(allowed).length)assert.equal(digest,'7fec40221e1f0b97d8d1d7e51219ef5086e69b56533977dd2b9525388828bec6','Inventario inicial distinto');
    }
  }
  const failures=Object.keys(sorted).filter(k=>sorted[k]>(allowed[k]??0));
  assert.deepEqual(failures,[],'Nuevos incumplimientos: '+failures.slice(0,25).join(', '));
  if(process.argv.includes('--prune')) {
    assert.ok(!process.env.CI);
    writeFileSync(path,JSON.stringify(sorted,null,2)+'\n');
  } else assert.deepEqual(Object.keys(allowed).filter(k=>allowed[k]!==sorted[k]),[],'Deuda saldada. Ejecuta node scripts/ci/tools/measure.mjs --prune');
}
console.log(result.length,'archivos analizados,',debt.size,'entradas de deuda identificadas');
