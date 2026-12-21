import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import { loadBridge } from './bridge.mjs';

const {projects} = await loadBridge('config');
projects.lp.gateway=56892;
const {startPlatform} = await loadBridge('services');
const {sql,service,containerName,waitUntil,assertLocalDocker,dir} = await loadBridge('docker');
const prefix = process.env.PUENTE_DIRECT_REPLAY_ID;
if(!prefix?.startsWith('replay-')) throw Error('requiere namespace dedicado');
assertLocalDocker();
const gate = path.join(fs.mkdtempSync(path.join(tmpdir(),'lp-perf-')),'gateway.mjs');
fs.writeFileSync(gate,fs.readFileSync(path.join(dir,'local-gateway.mjs'),'utf8').replace('"pc-" + project','"'+prefix+'-" + project'));
const server = createServer({allowHalfOpen:true},client=>{
  const cmd = "const s=require('node:net').connect(8000,'127.0.0.1');process.stdin.pipe(s);s.pipe(process.stdout);s.on('error',()=>process.exit(1));s.on('close',()=>process.exit());";
  const child=spawn('docker',['exec','-i',containerName('lp','gateway'),'node','-e',cmd],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  child.stdin.on('error',()=>client.destroy());child.on('error',()=>client.destroy());client.on('error',()=>child.kill());client.on('close',()=>child.kill());child.on('exit',()=>client.end());client.pipe(child.stdin);child.stdout.pipe(client);
});
await new Promise((resolve)=>server.listen(56892,'127.0.0.1',resolve));
await startPlatform('lp');
service('lp','gateway',{PUENTE_PROJECT:'lp'},['--mount','type=bind,source='+gate+',target=/puente/gateway.mjs,readonly'],['node','/puente/gateway.mjs']);
await waitUntil(async()=>{try{return (await fetch('http://127.0.0.1:56892/auth/v1/health')).ok&&sql('lp',"SELECT to_regclass('storage.objects') IS NOT NULL")==='t'}catch{return false}},'Auth',120);
console.log('LP LOCAL READY',process.pid);
