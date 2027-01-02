// PostgreSQL desechable, sin puertos publicados, red ni credenciales de proyecto.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectPostgres, localDocker } from './docker-local.mjs';
import { cleanInstall, installPlan, localInstall } from './erp-install.mjs';
import { selection } from './image-lock.mjs';
import { pullImage } from './pull-image.mjs';

const root = new URL('../../', import.meta.url);
const normalize = sql => sql.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
const read = file => normalize(readFileSync(new URL(file, root), 'utf8'));
const plan = installPlan();
const migrations = plan.map(step => step.file);
const tests = readdirSync(new URL('supabase/tests/', root))
  .filter(file => /^(?:librecarga|erp)-[a-z0-9-]+\.sql$/.test(file)).sort()
  .map(file => 'supabase/tests/' + file);
for (const name of [
  'librecarga-aislamiento-ci', 'librecarga-cierre-fiscal', 'librecarga-control-contable', 'librecarga-apertura',
  'librecarga-documento', 'librecarga-fechas', 'librecarga-fechas-efectivas', 'librecarga-recepcion',
  'librecarga-recepcion-segura', 'librecarga-rep-lote', 'librecarga-superadmin',
  'erp-contratos-cierre', 'erp-accesos-fiscales', 'erp-compatibilidad', 'erp-integridad',
  'erp-retiro-rpc', 'erp-cierre-integridad', 'erp-trazabilidad-cfdi',
]) assert.ok(tests.includes('supabase/tests/' + name + '.sql'), 'Falta la prueba de ' + name);

const [option, output, extra] = process.argv.slice(2);
const historyOnly = option === '--history' && !output;
assert(!option || historyOnly || (option === '--manifest' && output && !extra), 'Uso opcional --history o --manifest archivo-nuevo.json');
let manifest;
const base = process.env.BASE_SHA;
if (isMainThread && base && /^[0-9a-f]{40}$/.test(base) && !/^0+$/.test(base)) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  for (const file of git('ls-tree', '-r', '-z', '--name-only', base, 'supabase/migrations').split('\0')) {
    if (file.endsWith('.sql')) assert.ok(migrations.includes(file) && read(file) === normalize(git('show', base + ':' + file)), 'Cambio histórico: ' + file);
  }
}

function upgradeDatabase(psql) {
  const sql = plan.map(item => item.sql);
  const boundary = migrations.findIndex(file => file.includes('/20261227000001_'));
  const fiscal = migrations.findIndex(file => file.includes('/20261229000037_'));
  assert.ok(boundary > 0 && fiscal > boundary);
  // Reproducir el usuario de conexión de local-replay.mjs del puente.
  const bridge = read('scripts/ci/librecarga-bootstrap.sql') + `
    ALTER TABLE storage.buckets OWNER TO postgres;
    ALTER TABLE storage.objects OWNER TO postgres;
    CREATE SCHEMA puente_test;
  `;
  psql([bridge, ...sql.slice(0, boundary)].join('\n'));
  assert.equal(psql("SELECT to_regclass('public.lc_links') IS NULL"), 't');
  // Igual que el puente, crear un documento antes de la actualización.
  // La migración 31 debe conservarlo y detenerse si falta una columna fiscal.
  const legacyDoc = read('scripts/ci/erp-cfdi-base.sql');
  const parity = read(migrations.find(file => file.includes('/20261229000031_')));
  assert.doesNotMatch(legacyDoc + parity, /^\s*COMMIT\s*;/im);
  const before = 'BEGIN; SET LOCAL ROLE postgres;\n' + legacyDoc;
  assert.throws(() => psql(before+'ALTER TABLE public.cfdi_documents DROP COLUMN iva_16;\n'+parity+'\nROLLBACK;'),
    /Falta desglose de CFDI históricos/);
  assert.equal(psql(before+parity+"\nSELECT iva_16 FROM public.cfdi_documents WHERE id='qa-base';ROLLBACK;")
    .split(/\r?\n/).at(-2),'16.00');

  psql(sql.slice(boundary, fiscal).join('\n'));
  const legacy = read("scripts/ci/erp-fiel-heredada.sql");
  assert.match(legacy,/ROLLBACK;\s*$/i);
  assert.equal(psql(legacy.replace('-- MIGRACION_37',() => read(migrations[fiscal]))).split(/\r?\n/).at(-1),'ROLLBACK');
  // Una base sin revisión debe detenerse incluso si el cambio de nombre parece menor.
  // Nunca ejecutar COMMIT en los casos negativos.
  const expectRollback = (suffix, fault, message) => {
    const file = migrations.find(file => file.endsWith(suffix));
    assert(file);
    const body = read(file);
    assert.doesNotMatch(body,/^\s*COMMIT\s*;/im);
    assert.throws(() => psql('BEGIN; SET LOCAL ROLE postgres;\n'+fault+'\n'+body+'\nROLLBACK;'),message);
  };
  expectRollback('_erp_columnas_fiscales.sql',
    'ALTER TABLE public.third_parties ADD COLUMN erp_unreviewed text;', /Catálogo fiscal sin revisar/);
  expectRollback('_erp_columnas_fiscales.sql',
    "INSERT INTO public.user_profiles(id,email) VALUES(gen_random_uuid()::text,NULL);", /perfiles incompletos/);
  expectRollback('_erp_rutas_de_acceso.sql',
    'CREATE POLICY extra_test ON public.organizations FOR SELECT USING(false);', /políticas de acceso cambiaron/);
  expectRollback('_erp_cierre_compatible.sql',
    "CREATE FUNCTION public.close_year_poliza_atomic(integer) RETURNS integer LANGUAGE sql AS 'SELECT 1';",
    /Cierre anual o permisos sin revisar/);
  expectRollback('_erp_cierre_compatible.sql',
    "GRANT EXECUTE ON FUNCTION public.erp_close_year(text,integer,jsonb,jsonb,boolean) TO anon;",
    /Cierre anual o permisos sin revisar/);
  expectRollback('_erp_compatibilidad_rpc.sql',
    "CREATE FUNCTION public.create_poliza_atomic(integer) RETURNS integer LANGUAGE sql AS 'SELECT 1';", /RPC de compatibilidad/);
  expectRollback('_erp_restricciones_indices.sql',
    "CREATE INDEX extra_unreviewed ON public.polizas(folio);", /Restricciones o índices sin revisar/);
  expectRollback('_erp_funciones_heredadas.sql',
    "CREATE FUNCTION public.role_rank(integer) RETURNS integer LANGUAGE sql AS 'SELECT 1';", /funciones sin revisar/);
  psql(sql.slice(fiscal).join('\n'));
}

const image = selection('sql').db;

const docker = localDocker();
await pullImage(image);

async function exercise(upgrade) {
  const log = (...args) => console.log(upgrade ? '[actualización]' : '[limpia]', ...args);
  // Los escenarios con ROLLBACK y LOCK NOWAIT requieren controlar qué sesiones
  // compiten por tablas. Aislar el mantenimiento sólo en este contenedor efímero.
  // La prueba de cierre concurrente conserva las sesiones que crea explícitamente.
  const id = docker("run", "-d", "--network", "none", "--pull=never", "-e", "POSTGRES_PASSWORD=ci-local-test-only",
    image, "postgres", "-D", "/etc/postgresql",
    "-c", "config_file=/etc/postgresql/postgresql.conf", "-c", "cron.launch_active_jobs=off", "-c", "autovacuum=off");
  assert.match(id, /^[0-9a-f]{64}$/);
  try {
    const psql = await connectPostgres(id);
    assert.equal(psql("SELECT current_setting('server_version_num')::int/10000, current_setting('cron.launch_active_jobs'), current_setting('autovacuum');"), "17|off|off");
    if (upgrade) upgradeDatabase(psql);
    else psql(localInstall(plan));
    log(migrations.length, "migraciones aplicadas en PostgreSQL 17.");
    const balances = [];
    const capture = read("scripts/ci/erp-balances.sql");
    for (const file of tests) {
      log(file);
      const test = read(file);
      assert.match(test, /ROLLBACK;\s*$/i);
      const result = psql(test.replace(/ROLLBACK;\s*$/i, () => capture + "\nROLLBACK;")).split(/\r?\n/);
      assert.equal(result.at(-1), "ROLLBACK", "La prueba debe revertir sus datos");
      balances.push([file, result.filter(row => row.startsWith("QA-"))]);
    }
    log("Cierre fiscal simultáneo con el bloqueo de diciembre y P13");
    assert.equal(psql(read("scripts/ci/cierre-concurrente.sql")).split(/\r?\n/).at(-1), "ROLLBACK");
    const signature = "SET search_path=public;\n" + read("scripts/ci/erp-catalog.sql");
    const hash = () => psql(signature).split(/\r?\n/).at(-1);
    assert.equal(psql("SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND prosecdef AND proowner <> 'postgres'::regrole"), '0');
    const before = hash();
    // Las dos pruebas negativas deben abortar sin alterar el estado.
    assert.throws(() => psql(cleanInstall([])), /base local vacía/);
    const guard = plan.find(item => item.file.includes("_erp_permisos_despacho.sql"));
    assert.ok(guard);
    assert.throws(() => psql("BEGIN; CREATE POLICY erp_drift_test ON public.polizas FOR SELECT USING(false);\n"
      + guard.sql), /catálogo de autorización cambió/);
    assert.equal(hash(), before);
    log("Restauración transaccional de public, auth y storage");
    const db = "lp26_restore";
    const pg = (cmd, ...args) => docker("exec", id, cmd, "-U", "supabase_admin", ...args);
    const owner = psql("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()");
    assert.equal(owner, "postgres");
    pg("createdb", "-T", "template0", "-O", owner, db);
    pg("psql", "-d", db, "-Xq", "-v", "ON_ERROR_STOP=1", "-c",
      'ALTER SCHEMA public RENAME TO template_empty; CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions; CREATE EXTENSION "uuid-ossp" SCHEMA extensions;');
    pg("pg_dump", "-Fc", "-n", "auth", "-n", "storage", "-n", "public", "-f", "/tmp/erp.dump", "postgres");
    pg("pg_restore", "-1", "--exit-on-error", "-d", db, "/tmp/erp.dump");
    const check = read("scripts/ci/erp-data.sql") + "\n" + signature;
    const source = psql(check);
    const restored = psql(check, db);
    if (source !== restored) {
      const b = restored.split("\n");
      const a = source.split("\n");
      console.error("Líneas distintas", a.length, b.length, a.filter((v,i) => v !== b[i]).map(v => v.split("|")[0]).slice(0,5));
    }
    assert.ok(source === restored, "Difieren tablas, secuencias o esquema después de restaurar");
    if (output && !upgrade) {
      const query = execFileSync(process.execPath,[fileURLToPath(new URL('scripts/ci/erp-diff.mjs', root)),'--sql'],{encoding:'utf8'});
      const result = psql(query).split(/\r?\n/);
      assert.equal(result.pop(),'ROLLBACK');
      assert.equal(result.shift(),'BEGIN');
      assert.equal(result.shift(),'SET');
      manifest = JSON.parse(result.join('\n'));
      assert.equal(manifest.length,19);
    }
    assert(balances.some(([,results]) => results.some(row => row.startsWith('QA-aplicado|'))));
    return { hash: before, balances };
  } finally {
    docker("rm", "-f", "-v", id);
  }
}

// psql usa llamadas síncronas. Un hilo aparte mantiene independientes las dos bases.
async function upgradeInWorker() {
  const worker = new Worker(new URL(import.meta.url));
  let result;
  worker.once('message', data => { result = data; });
  const [code] = await once(worker, 'exit');
  assert.equal(code, 0, 'Falló la actualización');
  assert.ok(result, 'Actualización sin resultado');
  return result;
}

if (historyOnly) {
  assert.ok(base && /^[0-9a-f]{40}$/.test(base) && !/^0+$/.test(base));
  console.log(migrations.length, 'migraciones verificadas contra', base);
} else if (isMainThread) {
  const [upgrade, clean] = (await Promise.allSettled([upgradeInWorker(), exercise(false)])).map(route => {
    if (route.status === 'rejected') throw route.reason;
    return route.value;
  });
  assert.match(clean.hash,/^[a-f0-9]{32}$/);
  assert.equal(upgrade.hash,clean.hash,"Diferencia de catálogo entre instalación y actualización");
  assert.deepEqual(upgrade.balances, clean.balances, "Diferencia contable entre instalación y actualización");
  if (output) writeFileSync(output, JSON.stringify(manifest)+'\n',{ flag: 'wx', mode: 0o600 });
  console.log("LibrePaq en Git", tests.length, "suites por ruta y restauración verificada. Falta comparar con la copia externa.");
} else {
  parentPort.postMessage(await exercise(true));
}
