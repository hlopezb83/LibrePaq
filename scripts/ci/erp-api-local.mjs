import { pin } from './image-lock.mjs';
import { isLocalDocker } from './docker-local.mjs';
// Ensayo HTTP autocontenido de LibrePaq. Ningún puerto publicado, volumen o credencial del proyecto.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { cleanInstall, installPlan } from './erp-install.mjs';

const images = {
  pg:'public.ecr.aws/supabase/postgres:17.12.0.002', auth:'public.ecr.aws/supabase/gotrue:v2.198.0',
  rest:'public.ecr.aws/supabase/postgrest:v16.6', storage:'public.ecr.aws/supabase/storage-api:v1.98.8',
  node:'node:26.13.0-bookworm'
};
const containers = [];
const read = file => readFileSync(new URL(file,import.meta.url),'utf8').replaceAll('\r\n','\n');
function run(args,input) {
  return spawnSync('docker',args,{encoding:'utf8',input,windowsHide:true,maxBuffer:16*1024*1024,timeout:120000});
}
function docker(args,input) {
  const r = run(args,input);
  if (r.status!==0) throw Error('Error de Docker '+args[0]+' '+(r.error?.code ?? r.stderr?.slice(-450)));
  return r.stdout.trim();
}
assert.ok(isLocalDocker(() => docker(['context','inspect','--format','{{.Endpoints.docker.Host}}'])), 'Se necesita Docker local');
assert.equal(process.argv.length,2,'El ensayo usa las migraciones integradas');
for (const img of Object.values(images)) assert.equal(docker(['image','inspect','--format','{{.Id}}',img]), pin(img).id);
const plan = installPlan();
const install = cleanInstall(plan);
for (const id of ['27','47','48']) {
  assert(plan.some(step=>step.file.startsWith('supabase/migrations/202612290000'+id+'_')),'Expediente incompleto');
}
const password = randomBytes(24).toString('hex');
const secret = randomBytes(32).toString('hex');
const part = obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
const token = role=>{
  const msg=part({alg:'HS256',typ:'JWT'})+'.'+part({role,iss:'supabase',exp:Math.floor(Date.now()/1000)+1200});
  return msg+'.'+createHmac('sha256',secret).update(msg).digest('base64url');
};
const service = token('service_role'), anon = token('anon');
const url = role => 'postgres://'+role+':'+password+'@127.0.0.1:5432/postgres';
function start(img,network,env,cmd=[]) {
  const args = Object.entries(env).flatMap(([k,v])=>['-e',k+'='+v]);
  const id = docker(['run','--rm','--pull=never','-d','--network',network,...args,img,...cmd]);
  assert.match(id,/^[0-9a-f]{64}$/);
  containers.push(id);
  assert.equal(docker(['inspect','--format','{{.HostConfig.NetworkMode}} {{len .Mounts}}',id]),network+' 0');
  return id;
}
async function ready(check,label) {
  for(let n=0;n<60;n++){
    if(check()) return;
    await sleep(1000);
  }
  throw Error('Sin respuesta del servicio local '+label);
}
try {
  const db = start(images.pg,'none',{POSTGRES_PASSWORD:password},[
    'postgres','-D','/etc/postgresql','-c','config_file=/etc/postgresql/postgresql.conf','-c','cron.launch_active_jobs=off'
  ]);
  const net = 'container:'+db;
  const sql = input => docker(['exec','-i',db,'psql','-U','supabase_admin','-d','postgres','-XqAt','-v','ON_ERROR_STOP=1'],input);
  await ready(()=>run(['exec',db,'pg_isready','-h','127.0.0.1','-U','supabase_admin']).status===0,'PostgreSQL');
  assert.equal(sql("SHOW cron.launch_active_jobs;"),'off');
  sql(['authenticator','supabase_auth_admin','supabase_storage_admin'].map(r=>"ALTER ROLE "+r+" PASSWORD '"+password+"';").join('\n'));
  start(images.auth,net,{
    GOTRUE_API_HOST:'127.0.0.1',GOTRUE_API_PORT:'9999',API_EXTERNAL_URL:'http://127.0.0.1:9999',
    GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:url('supabase_auth_admin'),GOTRUE_SITE_URL:'http://127.0.0.1',
    GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',
    GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',
    GOTRUE_MAILER_AUTOCONFIRM:'true',GOTRUE_DISABLE_SIGNUP:'true'
  });
  start(images.rest,net,{
    PGRST_DB_URI:url('authenticator'),PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',
    PGRST_JWT_SECRET:secret,PGRST_SERVER_PORT:'3000',PGRST_LOG_LEVEL:'error'
  });
  start(images.storage,net,{
    ANON_KEY:anon,SERVICE_KEY:service,AUTH_JWT_SECRET:secret,DATABASE_URL:url('supabase_storage_admin'),
    POSTGREST_URL:'http://127.0.0.1:3000',FILE_SIZE_LIMIT:'52428800',STORAGE_BACKEND:'file',
    FILE_STORAGE_BACKEND_PATH:'/var/lib/storage',TENANT_ID:'isolated',REGION:'local',GLOBAL_S3_BUCKET:'local',
    ENABLE_IMAGE_TRANSFORMATION:'false'
  });
  const client = start(images.node,net,{ERP_TEST_ONLY:'isolated-26',TEST_SERVICE:service,TEST_ANON:anon},['sleep','infinity']);
  const js = (file,...options)=>console.log(docker(['exec','-i',client,'node','--input-type=module','-',...options],read(file)));
  await ready(()=>sql("select to_regclass('storage.objects') IS NOT NULL AND to_regclass('auth.sessions') IS NOT NULL;")==='t','Storage y Auth');
  sql("SET client_min_messages=warning; CREATE SCHEMA IF NOT EXISTS supabase_migrations; "+
    "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations(version text primary key,name text,statements text[]); "+
    "CREATE EXTENSION IF NOT EXISTS pg_cron; CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions; "+
    "GRANT USAGE ON SCHEMA supabase_migrations TO postgres; GRANT SELECT,INSERT ON supabase_migrations.schema_migrations TO postgres; "+
    "SET ROLE postgres;\n"+install+"\nNOTIFY pgrst,'reload schema';");
  await ready(()=>run(['exec',client,'node','-e',
    "fetch('http://127.0.0.1:9999/health').then(r=>process.exit(r.ok?0:1))"]).status===0,'GoTrue');
  sql(read('../../supabase/tests/erp-expediente.sql'));
  js('erp-roles-init.mjs');
  sql("SET erp.fixture='isolated-26';\n"+read('erp-roles-fixture.sql'));
  sql(read('erp-cierre-contencion.sql'));
  js('erp-roles.mjs','--access','--dossier');
  sql("SET erp.fixture='isolated-26';\n"+read('erp-firm-fixture.sql'));
  js('erp-roles.mjs','--firm');
} finally {
  for(const id of containers.reverse()) {
    const r=run(['rm','-f','-v',id]);
    if (r.status!==0 && !r.stderr.includes('No such container')) {
      console.error('No se pudo retirar el contenedor de prueba',id.slice(0,12));
      process.exitCode=1;
    }
  }
}
