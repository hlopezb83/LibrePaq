import { spawnSync } from 'node:child_process';
import { readFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';

// El runner sólo publica categorías propias. Los textos SQL, nombres de usuario,
// mensajes de error, comandos y parámetros del informe nunca se interpolan.
const causes = [
  [/^Firma, propietario, cuerpo o acceso a funciones sin revisar/, 'Cambió una firma, su propietario, su definición o sus permisos'],
  [/^Falta desglose de CFDI históricos/, 'Existen CFDI anteriores sin las columnas de desglose fiscal'],
  [/^Catálogo fiscal sin revisar/, 'El catálogo fiscal difiere de la versión verificada'],
  [/^(?:permission denied|must be owner|insufficient privilege)/i, 'Permisos insuficientes para la migración'],
  [/^(?:relation|column|function|schema|type) .* does not exist/i, 'Falta un objeto requerido por la migración'],
  [/^(?:duplicate key|.* violates .* constraint)/i, 'Una restricción de integridad impide el cambio'],
  [/^(?:canceling statement due to .*timeout|deadlock detected)/i, 'Tiempo de espera agotado o bloqueo de base de datos'],
  [/^syntax error/i, 'Error de sintaxis SQL'],
];

function command(program, args) {
  const result = spawnSync(program,args,{encoding:'utf8',timeout:5000,maxBuffer:2*1024*1024,windowsHide:true});
  if (result.status !== 0) throw Error('Sin diagnóstico local');
  return result;
}

function inspectReplay(side, step) {
  const docker = (...args) => command('docker',args);
  const endpoint = (process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT) ||
    docker('context','inspect','--format','{{.Endpoints.docker.Host}}').stdout.trim();
  if (!/^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i.test(endpoint)) return null;
  const label = '{{index .Config.Labels "dev.librecarga.puente-contable"}} {{.HostConfig.NetworkMode}} {{.Id}}';
  const [scope,net,id] = docker('inspect','--format',label,'pc-'+side+'-db').stdout.trim().split(' ');
  if (scope!=='local-v1' || net!=='pc-puente-interno' || !/^[a-f0-9]{64}$/.test(id) ||
    docker('network','inspect','--format','{{.Internal}}',net).stdout.trim()!=='true') return null;
  const from = new Date(step.inicio).toISOString(), until = new Date(step.fin).toISOString();
  const applied = docker('exec',id,'psql','-U','supabase_admin','-d','postgres','-XqAt','-v','ON_ERROR_STOP=1',
    '-c','BEGIN READ ONLY; SELECT file FROM puente_test.migrations; ROLLBACK;').stdout;
  const script = docker('exec',id,'grep','-F','\\echo APLICANDO ','/tmp/puente-replay.sql').stdout;
  const log = docker('logs','--since',from,'--until',until,'--tail','350',id);
  const root = side==='lp' ? resolve('../LibrePaq') : process.cwd();
  const tracked = command('git',['-C',root,'ls-files','--','supabase/migrations','supabase/schema/squash',
    'scripts/ci/drizzle-history','drizzle/migrations']).stdout;
  return { applied,script,tracked,log:log.stderr+'\n'+log.stdout };
}

export function diagnosis(report, inspect=inspectReplay) {
  const steps = report?.etapas;
  if (!Array.isArray(steps)) return null;
  const i = steps.findIndex(s=>s?.estado==='fallido');
  if (i<0) return null;
  const step=steps[i];
  const parts=['Puente', 'Etapa '+(i+1)+' de '+steps.length];
  const cmd=Array.isArray(step.comando) ? step.comando : [];
  let classified=false;
  if (cmd[1]==='scripts/puente/local-replay.mjs' && ['lc','lp'].includes(cmd[2])) {
    const side=cmd[2];
    parts.push((cmd.includes('--base')?'Catálogo base de ':'Migraciones de ')+(side==='lp'?'LibrePaq':'LibreCarga'));
    try {
      const data = inspect(side,step);
      if (data) {
        const done=new Set(data.applied.split(/\r?\n/));
        const next=data.script.split(/\r?\n/).filter(s=>s.startsWith('\\echo APLICANDO '))
          .map(s=>s.slice('\\echo APLICANDO '.length)).find(f=>!done.has(f));
        if (next && /^(?:supabase\/(?:migrations|schema\/squash)|scripts\/ci\/drizzle-history|drizzle\/migrations)\/[\w.-]+\.sql$/.test(next)
          && data.tracked.split(/\r?\n/).includes(next)) parts.push('Primera migración sin confirmar '+next);
        const errors = data.log.split(/\r?\n/).flatMap(line=>{
          const match = /^\[local\] [\d:. -]+ UTC \[\d+\] (?:supabase_admin|postgres)@postgres ERROR:\s+(.+)$/.exec(line);
          return match ? [match[1]] : [];
        });
        const cause = causes.find(([pattern])=>pattern.test(errors.at(-1)??''));
        if (cause) { parts.push(cause[1]); classified=true; }
      }
    } catch { /* No sustituir el fallo original ni publicar stderr. */ }
  } else {
    const known = ['local-services','local-independent','local-check','local-contract','local-history-http',
      'local-capabilities','local-integration','local-review','local-foreign','local-foreign-integrity',
      'local-regression','local-rounding','local-adjustment','local-collection','local-review-collection',
      'local-replay-direct','local-boundaries','local-correction','local-storage'];
    const script=known.find(name=>cmd[1]==='scripts/puente/'+name+'.mjs');
    if (script) parts.push(script);
  }
  if (step.errorEjecucion==='ETIMEDOUT') parts.push('Tiempo de espera agotado');
  else if (step.errorEjecucion==='ENOENT') parts.push('Ejecutable local no disponible');
  else if (step.coincideConActualizacion===false) parts.push('El historial difiere de la actualización');
  else if (!classified) parts.push('Causa sin clasificar');
  return parts.join(' · ');
}

export function reportFailure(file) {
  try {
    const summary=diagnosis(JSON.parse(readFileSync(file,'utf8')));
    if (!summary) return;
    console.error('::error title=Puente contable::'+summary);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,'\n**'+summary+'**\n');
  } catch { /* Un informe ausente o incompleto no altera la salida del CI. */ }
}
