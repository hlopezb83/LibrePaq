import assert from 'node:assert/strict';
import test from 'node:test';
import { isLocalDocker } from './docker-local.mjs';

test('El laboratorio sólo acepta sockets locales y respeta el contexto de Docker', () => {
  const unexpected = () => assert.fail('No se debe consultar otro destino');
  for (const host of ['unix:///run/ci/docker.sock', 'npipe:////./pipe/docker_engine']) {
    assert.equal(isLocalDocker(unexpected, { DOCKER_HOST: host }), true);
  }
  for (const host of ['tcp://127.0.0.1:2375', 'ssh://remote', 'unix://remote/socket']) {
    assert.equal(isLocalDocker(unexpected, { DOCKER_HOST: host }), false);
  }
  const context = { DOCKER_CONTEXT: 'explicit', DOCKER_HOST: 'unix:///var/run/docker.sock' };
  assert.equal(isLocalDocker(() => 'ssh://remote', context), false);
  assert.equal(isLocalDocker(() => 'unix:///var/run/docker.sock', {}), true);
});
import { companion, relevant, resolvePlan, stableRevision } from './puente-plan.mjs';
import { gate, latestSuccessfulRun, validate } from './puente-verify.mjs';
const lc='1'.repeat(40),lp='2'.repeat(40),base='3'.repeat(40);
const source='jfcaicedoobando-arch/librecarga',target='hlopezb83/LibrePaq';
const link=(repo,num)=>'Puente-PR: https://github.com/'+repo+'/pull/'+num;
const pr=(repo,sha,n,body)=>({number:n,body,state:'open',base:{ref:'main',sha:base},head:{sha,repo:{full_name:repo}}});
test('La omisión sólo se permite sin impacto',()=>{
  assert.ok(!relevant(['docs/x.md']));
  for (const p of ['scripts/puente/a','supabase/migrations/1','src/views/LibreCargaView.tsx','src/features/cxp/pago.ts','unknown']) assert.ok(relevant(['docs/x.md',p]));
  gate([],[],'skipped',[]);
  assert.throws(()=>gate([],[],'cancelled',[]));
  assert.throws(()=>companion(link('unknown/other',9),target));
});
test('Pareja recíproca y referencias estables', async()=>{
  const event={pull_request:pr(source,lc,12,link(target,8))};
  const peer=pr(target,lp,8,link(source,12));
  const get=async(repo,path)=>{assert.equal(repo,target);return path==='commits/main'?{sha:base}:peer};
  const rows=await resolvePlan(source,event,lc,get,()=>false);
  assert.deepEqual(rows,[{lc,lp:base,slot:'stable'},{lc,lp,slot:'paired'}]);
  peer.body='';
  await assert.rejects(resolvePlan(source,event,lc,get));
  const alt=await resolvePlan(target,{pull_request:peer},lp,async()=>({sha:lc}),()=>true);
  assert.deepEqual(alt,[{lc,lp,slot:'stable'}]);
});
test('Falla si faltan etapas, cambian revisiones o se omite el laboratorio',()=>{
  const pair={lc,lp,slot:'stable'}, estado='aprobado';
  const report={estado,commits:{libreCarga:lc,librePaq:lp},etapas:Array.from({length:30},(_,i)=>({estado,codigo:0,nombre:String(i)}))};
  const names=report.etapas.map(e=>e.nombre);
  const proof=validate(report,pair,names);
  gate([pair],[pair],'success',[proof]);
  assert.throws(()=>gate([pair],[{...pair,lp:base}],'success',[proof]));
  assert.throws(()=>gate([pair],[pair],'skipped',[]));
  assert.throws(()=>gate([pair],[pair],'success',[]));
  report.etapas[1].estado='fallido';
  assert.throws(()=>validate(report,pair,names));
});

test('Bloquea evidencia cancelada, casos ausentes, rol cambiado y repositorio distinto', async()=>{
  const pair={lc,lp,slot:'stable'};
  assert.throws(()=>gate([pair],[pair],'cancelled',[]));
  assert.throws(()=>gate([pair],[pair],'success',[{...pair,tests:[],stages:30}]));
  const event={pull_request:pr(source,lc,12,link(target,8))};
  const foreign=pr('otro/repo',lp,8,link(source,12));
  await assert.rejects(resolvePlan(source,event,lc,async(_,path)=>path.startsWith('commits/')?{sha:base}:foreign));
  const counterpart=pr(target,lp,8,link(source,12));
  counterpart.state='closed';
  await assert.rejects(resolvePlan(source,event,lc,async(_,path)=>path.startsWith('commits/')?{sha:base}:counterpart));
});
test('No acepta informes de cobertura vacíos o por debajo del mínimo', async()=>{
  const { verify }=await import('./line-coverage.mjs');
  assert.throws(()=>verify('',[],0));
  const data='SF:src/model.ts\nDA:1,1\nDA:2,0\nend_of_record\n';
  assert.throws(()=>verify(data,[],51));
  assert.equal(verify(data,[],50),50);
});

test('Reintento limitado a descargas transitorias, jamás ante errores permanentes', async()=>{
  const {pullImage}=await import('./pull-image.mjs');
  const image='public.ecr.aws/supabase/storage-api:v1.98.8';
  const busy={status:1,stderr:'toomanyrequests: Rate exceeded'};
  const sleeps=[];
  let count=0;
  await pullImage(image,()=>++count===2?{status:0}:busy,async ms=>sleeps.push(ms));
  assert.equal(count,2);
  assert.equal(sleeps.length,1);
  let tries=0;
  await assert.rejects(pullImage(image,()=>{tries++;return busy},async()=>{}));
  assert.equal(tries,5);
  await assert.rejects(pullImage(image,()=>({status:1,stderr:'manifest unknown'}),async ms=>sleeps.push(ms)));
  assert.equal(sleeps.length,1);
  await assert.rejects(pullImage('otro:latest',()=>({status:0})));
  for (const tag of ['bookworm', 'bookworm-slim']) {
    await pullImage('node:26.13.0-' + tag, () => ({status:0}));
  }
  await assert.rejects(pullImage('node:26.13.0-bookworm-slim-extra', () => ({status:0})));
});

test('La transición sólo usa la rama inicial mientras falte el puente en main', async()=>{
  const bootstrap='codex/puente-contable';
  const current=pr(source,lc,648,'');
  current.head.ref=bootstrap;
  let history=[];
  const get=async(repo,path)=>{
    assert.equal(repo,target);
    if(path==='commits/main')return {sha:base};
    if(path==='commits/'+bootstrap)return {sha:lp};
    assert.ok(path.endsWith('20261227000001_librecarga.sql'));
    return history;
  };
  assert.equal(await stableRevision('lc',current,false,get),lp);
  assert.equal(await stableRevision('lc',undefined,true,get),lp);
  assert.equal(await stableRevision('lc',{...current,number:1234},false,get),base);
  history=[{sha:base}];
  assert.equal(await stableRevision('lc',current,false,get),base);
  history=null;
  await assert.rejects(stableRevision('lc',current,false,get));
});

test('Las líneas antiguas no diluyen el 80 % general ni el 90 % financiero', async()=>{
  const {verify}=await import('./line-coverage.mjs');
  for(const [file,limit] of [['src/catalog.ts',8],['src/pagos.ts',9],['src/facturacion.ts',9],['src/cfdi.ts',9],['src/bancos.ts',9],['src/types/poliza.ts',9]]){
    const lines=Array.from({length:10},(_,i)=>i+1);
    const report=n=>'SF:'+file+'\n'+lines.map(i=>'DA:'+i+','+Number(i<=n)).join('\n')+'\nDA:15,1\nend_of_record\n';
    assert.ok(verify(report(limit),[{file,lines}],0)>limit*10);
    assert.throws(()=>verify(report(limit-1),[{file,lines}],0),/líneas nuevas/);
  }
});

test('Cada oleada compara la base real y la pareja recíproca, sin aceptar otra base',async()=>{
  for (const ref of ['codex/ci-homologacion','codex/deuda-03']) {
    const local=pr(source,lc,650,link(target,10)), peer=pr(target,lp,10,link(source,650));
    local.base.ref=peer.base.ref=ref;
    local.head.ref='codex/deuda-01';
    const get=async(repo,path)=>{assert.equal(repo,target);return path==='commits/'+ref?{sha:base}:peer};
    const run=()=>resolvePlan(source,{pull_request:local},lc,get,()=>true);
    assert.deepEqual(await run(),[{lc,lp:base,slot:'stable'},{lc,lp,slot:'paired'}]);
    peer.base.ref='main';
    await assert.rejects(run);
    local.body='';
    await assert.rejects(run);
  }
});

test('La vigencia exige el último CI del PR y del commit incluso con eventos en el mismo segundo', () => {
  const request = pr(target, lp, 13, link(source, 653));
  const current = {
    id: 41, run_number: 153, run_attempt: 1, head_sha: lp, pull_requests: [{number:13}],
    created_at: '2026-12-14T12:23:38Z', status: 'completed', conclusion: 'success',
  };
  const old = {...current, id: 40, run_number: 152, conclusion: 'cancelled'};
  const other = {...current, id: 42, run_number: 154, pull_requests: [{number:12}]};
  for (const order of [[old,current],[current,old]]) {
    assert.equal(latestSuccessfulRun([other,...order],request,target).id,41);
  }
  for (const change of [
    {run_number:154,conclusion:'failure'},
    {run_number:154,conclusion:'cancelled'},
    {run_number:154,status:'queued',conclusion:null},
    {run_attempt:2,status:'in_progress',conclusion:null},
    {run_number:undefined},
  ]) {
    assert.throws(()=>latestSuccessfulRun([current,{...current,...change}],request,target));
  }
  assert.throws(()=>latestSuccessfulRun([other,{...current,head_sha:lc}],request,target));
});

test('LibrePaq detecta el puente en main tras la migración 0156 de crédito', async()=>{
  const current=pr(target,lp,8,'');
  current.head.ref='codex/puente-contable';
  const get=async(repo,path)=>{
    assert.equal(repo,source);
    if(path==='commits/main') return {sha:base};
    assert.equal(path,'commits?sha='+base+'&per_page=1&path=drizzle/migrations/0157_librepaq_integracion.sql');
    return [{sha:lc}];
  };
  assert.equal(await stableRevision('lp',current,false,get),base);
  assert.equal(await stableRevision('lp',undefined,true,get),base);
});

test('Las seis imágenes se descargan una vez, como máximo dos simultáneas', async () => {
  const { pullImages } = await import('./pull-image.mjs');
  const images = { db:1, auth:2, rest:3, storage:4, edge:5, gateway:6 };
  const seen = [];
  let active = 0, peak = 0;
  await pullImages(images, async image => {
    seen.push(image);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
  });
  assert.equal(peak, 2);
  assert.deepEqual(seen.slice(0, 2), [images.db, images.storage]);
  assert.deepEqual(seen.sort(), [1,2,3,4,5,6]);
  let settled = false;
  await assert.rejects(pullImages(images, async image => {
    if (image === 1) throw Error('fallo de Docker');
    await new Promise(resolve => setImmediate(resolve));
    settled = true;
  }), /fallo de Docker/);
  assert.equal(settled, true);
});

test('El build espera la plataforma y el navegador exige éxito de ambos procesos', async t => {
  const { prepareLab } = await import('./puente-lab.mjs');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const root = mkdtempSync(join(tmpdir(), 'ci-puente-'));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  for (const failure of ['ninguno','inicio','api','build']) {
    const out = join(root, failure);
    const order = [];
    const started = Promise.withResolvers();
    const run = prepareLab(out, async (file, ...args) => {
      if (file === 'local-evidence.mjs') {
        assert.deepEqual(args, ['--run','--out',out]);
        mkdirSync(out);
        if (failure === 'inicio') throw Error('inicio');
        await new Promise(resolve => setImmediate(resolve));
        writeFileSync(join(out, 'resultado.json'), JSON.stringify({etapas:[{estado:'aprobado'}]}));
        order.push('plataforma');
        await started.promise;
        order.push('api');
        if (failure === 'api') throw Error('api');
      } else {
        started.resolve();
        assert.equal(file, 'browser/apps.mjs');
        assert.deepEqual(args, ['--build','lc','lp']);
        order.push('build');
        if (failure === 'build') throw Error('build');
      }
    });
    if (failure === 'ninguno') await run;
    else await assert.rejects(run, new RegExp(failure));
    assert.deepEqual(order, failure === 'inicio' ? [] : ['plataforma','build','api']);
    await assert.rejects(prepareLab(out), /nuevo/);
  }
});

test('El diagnóstico muestra exclusivamente el primer archivo sin confirmar y la categoría de la causa', async()=>{
  const {diagnosis} = await import('./puente-diagnostico.mjs');
  const first='supabase/migrations/20261229000038_erp_rutas_de_acceso.sql';
  const next='supabase/migrations/20261229000039_erp_funciones_heredadas.sql';
  const secret='secreto-ficticio';
  const step={estado:'fallido',nombre:secret,comando:['node','scripts/puente/local-replay.mjs','lp',secret]};
  const sample={etapas:[{estado:'aprobado'},step,{estado:'pendiente'}]};
  const data={applied:first+'\n',tracked:[first,next].join('\n'),
    script:[first,next].map(f=>'\\echo APLICANDO '+f).join('\r\n'),
    log:'[local] 2026-12-22 06:25:40.500 UTC [16] supabase_admin@postgres ERROR:  Firma, propietario, cuerpo o acceso a funciones sin revisar '+secret+'\nDETAIL: '+secret};
  const text=diagnosis(sample,(side,stage)=>{assert.equal(side,'lp');assert.equal(stage,step);return data;});
  assert.ok(text.includes('Etapa 2 de 3') && text.includes(next) && text.includes('propietario'));
  assert.ok(!text.includes(secret) && !text.includes(first));
  const missing=diagnosis(sample,()=>({...data,log:data.log.replace('Firma, propietario, cuerpo o acceso a funciones sin revisar','Falta desglose de CFDI históricos')}));
  assert.match(missing,/columnas de desglose fiscal/);
  assert.ok(!missing.includes(secret));
  const unknown=diagnosis(sample,()=>({...data,tracked:'',log:'ERROR: '+secret}));
  assert.ok(!unknown.includes(next) && !unknown.includes(secret) && unknown.includes('sin clasificar'));
  assert.match(diagnosis(sample,()=>{throw Error(secret);}),/^Puente · Etapa 2 de 3 · Migraciones de LibrePaq · Causa sin clasificar$/);
  assert.equal(diagnosis({etapas:[]}),null);
});

test('Un comando de diagnóstico inesperado no consulta Docker ni expone contenido de la etapa',async()=>{
  const {diagnosis} = await import('./puente-diagnostico.mjs');
  let queries=0;
  const text=diagnosis({etapas:[{estado:'fallido',comando:['node','scripts/puente/local-replay.mjs','lp\n::error::privado'],
    errorEjecucion:'ENOENT'}]},()=>{queries++;});
  assert.equal(queries,0);
  assert.equal(text,'Puente · Etapa 1 de 1 · Ejecutable local no disponible');
});
