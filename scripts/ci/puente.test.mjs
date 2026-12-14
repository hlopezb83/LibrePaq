import assert from 'node:assert/strict';
import test from 'node:test';
import { companion, relevant, resolvePlan } from './puente-plan.mjs';
import { gate, validate } from './puente-verify.mjs';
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
