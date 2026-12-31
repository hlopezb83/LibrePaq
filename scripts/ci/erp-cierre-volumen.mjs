import { pin, selection } from './image-lock.mjs';
// Ensayo local independiente de PostgreSQL. No descarga imágenes ni acepta destinos de base de datos.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connectPostgres, localDocker } from './docker-local.mjs';
import { localInstall, installPlan } from './erp-install.mjs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const plan = installPlan();
const image = selection('sql').db;
const docker = localDocker();
assert.equal(docker('image','inspect',image,'--format','{{.Id}}'),pin(image).id);
console.log('Migraciones',plan.length,'imagen',pin(image).id);
console.log('Procesadores y memoria de Docker en bytes',docker('info','--format','{{.NCPU}} {{.MemTotal}}'));
const install = localInstall(plan);

// Cada tamaño parte de una instalación limpia. Todos los datos viven dentro del contenedor.
for (const [journals, groups] of [[3072,32],[30720,32],[30720,4]]) {
  const id = docker('run','-d','--network','none','--pull=never','--label','librepaq.test=cierre-volumen',
    '-e','POSTGRES_PASSWORD=ci-local-test-only',image,'postgres','-D','/etc/postgresql',
    '-c','config_file=/etc/postgresql/postgresql.conf','-c','cron.launch_active_jobs=off');
  assert.match(id,/^[0-9a-f]{64}$/);
  try {
    assert.equal(docker('inspect',id,'--format','{{.HostConfig.NetworkMode}}|{{len .Mounts}}'),'none|0');
    console.log('Ensayo con',journals,'pólizas del año y',groups*3+1,'renglones de cierre en',id.slice(0,12));
    const psql = await connectPostgres(id, { quiet: true, timeout: 300_000 });
    assert.equal(psql("SELECT current_setting('server_version_num')::int/10000, current_setting('cron.launch_active_jobs')"),'17|off');
    psql(install);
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
