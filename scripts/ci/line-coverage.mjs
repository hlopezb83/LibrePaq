import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, appendFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
// Usa el compilador del control de calidad. Una interfaz de varias líneas no produce JavaScript.
// No se ejecuta el módulo. Los imports con efectos y las reexportaciones de valores sí cuentan.
export function emitsRuntime(file, source) {
  const ts = require('./tools/node_modules/typescript/lib/typescript.js');
  const output = ts.transpileModule(source, {
    fileName: file, reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
      moduleDetection: ts.ModuleDetectionKind.Force, jsx: ts.JsxEmit.ReactJSX, removeComments: true,
    },
  });
  assert.ok(!output.diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error),
    'No se pudo analizar ' + file);
  return !/^(?:export\s*\{\s*\};?)?$/.test(output.outputText.trim());
}

const normalize = p=>p.replaceAll('\\','/');
export const production = file=>/^src\/.*\.tsx?$/.test(file)&&!/(?:\/(?:__tests__|test|fixtures|generated)\/|\.(?:test|spec|d)\.tsx?$|database\.types\.ts$)/.test(file);
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:64e6});

export function changes(base){
  if(!base||/^0+$/.test(base))return [];
  assert.match(base,/^[a-f0-9]{40}$/);
  const files=git('diff','--name-only','--no-renames','--diff-filter=AM','-z',base,'HEAD','--','src').split('\0').filter(production);
  return files.map(file=>{
    const diff=git('diff','--no-ext-diff','--no-color','-U0',base,'HEAD','--',file);
    const lines=[];
    for(const match of diff.matchAll(/^@@ -[^ ]+ \+(\d+)(?:,(\d+))? @@/gm)){
      for(let i=0;i<Number(match[2]??1);i++) lines.push(Number(match[1])+i);
    }
    return {file,lines};
  });
}
export function parseLcov(input){
  const stats=new Map();
  for(const section of input.split('end_of_record')){
    const name=/^SF:(.+)$/m.exec(section)?.[1]?.trim();
    if(!name)continue;
    const file=normalize(relative(process.cwd(),resolve(normalize(name))));
    if(!production(file))continue;
    const hits=stats.get(file)??new Map();
    for (const m of section.matchAll(/^DA:(\d+),(\d+)/gm))hits.set(+m[1],hits.get(+m[1])||Number(m[2])>0);
    stats.set(file,hits);
  }
  return stats;
}
export function verify(input,changed,floor,historical=false,read=file=>readFileSync(file,'utf8')){
  const stats=parseLcov(input);
  const data=[...stats].filter(([file])=>!historical || !file.includes('/types/')).flatMap(([,m])=>[...m.values()]);
  const percentage=100*data.filter(Boolean).length/data.length;
  assert.ok(data.length&&percentage>=floor,'Cobertura global '+percentage.toFixed(2)+'% por debajo de '+floor+'%');
  for(const {file,lines} of changed){
    const hits=stats.get(file);
    if(!hits?.size){
      assert.ok(!emitsRuntime(file, read(file)), file+' sin cobertura');
      continue;
    }
    const touched=lines.filter(n=>hits.has(n));
    if(!touched.length)continue;
    const percent=touched.filter(n=>hits.get(n)).length*100/touched.length;
    const min=/factur|cfdi|invoice|bank|banc|cartera|impuest|tax[-_.]|tipo[-_]?cambio|costo|costeo|comision|contab|poliza|pago|payment|revers|reconcili|abono|cobro|moneda|tesorer|importe|financ|ledger|librepaq|librecarga|approv|aprob|fiscal|cx[pc]|engine|money|amount|rounding|concilia/i.test(file)?90:80;
    assert.ok(percent>=min,file+' · líneas nuevas '+percent.toFixed(2)+'%, mínimo '+min+'%');
  }
  return percentage;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const changed=changes(process.env.BASE_SHA);
  const lc=process.argv.includes('--lc');
  if(lc){
    if(!changed.length){console.log('Sin cambios productivos en src.');process.exit(0)}
    execFileSync(process.execPath,['node_modules/vitest/vitest.mjs','related','--run','--coverage',
      '--coverage.reporter=lcov','--coverage.thresholds.lines=0','--coverage.thresholds.branches=0',
      '--coverage.thresholds.statements=0','--coverage.thresholds.functions=0',
      ...changed.map(c=>'--coverage.include='+c.file),...changed.map(c=>c.file)],{stdio:'inherit'});
  }
  const path=lc?'coverage/lcov.info':'reports/coverage/lcov.info';
  const score=verify(readFileSync(path,'utf8'),changed,lc?0:Number(readFileSync('scripts/ci/coverage-floor.txt','utf8')),!lc);
  const summary='Cobertura '+(lc?'de módulos modificados':'histórica LCOV')+' '+score.toFixed(2)+'% · '+changed.length+' archivos productivos modificados.';
  console.log(summary);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
}
