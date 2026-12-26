import { pin } from './image-lock.mjs';
import { isLocalDocker } from './docker-local.mjs';
// Ensayo local independiente de PostgreSQL. No descarga imágenes ni acepta destinos de base de datos.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { cleanInstall, installPlan } from './erp-install.mjs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const plan = installPlan();
const image = 'public.ecr.aws/supabase/postgres:17.12.0.002';
const docker = (...args) => execFileSync('docker', args, { encoding:'utf8', windowsHide:true }).trim();
assert.ok(isLocalDocker(() => docker('context','inspect','--format','{{.Endpoints.docker.Host}}')), 'Se necesita Docker local');
assert.equal(docker('image','inspect',image,'--format','{{.Id}}'),pin(image).id);
console.log('Migraciones',plan.length,'imagen',pin(image).id);
console.log('Procesadores y memoria de Docker en bytes',docker('info','--format','{{.NCPU}} {{.MemTotal}}'));
const bootstrap = read('./librecarga-bootstrap.sql') + `
  GRANT USAGE ON SCHEMA supabase_migrations TO postgres;
  GRANT SELECT,INSERT ON supabase_migrations.schema_migrations TO postgres;
  ALTER TABLE storage.buckets OWNER TO postgres;
  ALTER TABLE storage.objects OWNER TO postgres;
  CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
  CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
  SET ROLE postgres;
`;

// Cada tamaño parte de una instalación limpia. Todos los datos viven dentro del contenedor.
for (const [journals, groups] of [[3072,32],[30720,32],[30720,4]]) {
  const id = docker('run','-d','--network','none','--pull=never','--label','librepaq.test=cierre-volumen',
    '-e','POSTGRES_PASSWORD=ci-local-test-only',image,'postgres','-D','/etc/postgresql',
    '-c','config_file=/etc/postgresql/postgresql.conf','-c','cron.launch_active_jobs=off');
  assert.match(id,/^[0-9a-f]{64}$/);
  const psql = input => {
    const p = spawnSync('docker',['exec','-i',id,'psql','-U','supabase_admin','-d','postgres',
      '-XqAt','-v','ON_ERROR_STOP=1'],{ input,encoding:'utf8',windowsHide:true,timeout:300000 });
    if (p.error) throw p.error;
    if (p.status !== 0) throw Error(p.stdout.slice(-350)+'\n'+p.stderr.slice(-1600));
    return p.stdout.trim();
  };
  try {
    assert.equal(docker('inspect',id,'--format','{{.HostConfig.NetworkMode}}|{{len .Mounts}}'),'none|0');
    console.log('Ensayo con',journals,'pólizas del año y',groups*3+1,'renglones de cierre en',id.slice(0,12));
    for (let n=0; ; n++) {
      if (n===90) throw Error('PostgreSQL no arrancó');
      if (spawnSync('docker',['exec',id,'pg_isready','-h','127.0.0.1','-U','supabase_admin'],
        { windowsHide:true }).status===0) break;
      await sleep(1000);
    }
    assert.equal(psql("SELECT current_setting('server_version_num')::int/10000, current_setting('cron.launch_active_jobs')"),'17|off');
    psql(bootstrap+'\n'+cleanInstall(plan));
    const output = psql(`SET erp.fixture='cierre-volumen'; SET erp.journals='${journals}'; SET erp.groups='${groups}';\n`
      +read('./erp-cierre-volumen.sql'));
    const sample = JSON.parse(output);
    assert.equal(sample.polizas,journals*1.25+1);
    assert.equal(sample.partidas,journals*5+2);
    assert.equal(sample.renglones,groups*3+1);
    assert.equal(sample.mediciones.length,6);
    assert.equal(sample.utilidad,journals*100-4.99);
    console.log(JSON.stringify(sample));
  } finally {
    docker('rm','-f','-v',id);
  }
}
