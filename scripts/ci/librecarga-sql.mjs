import { isLocalDocker } from './docker-local.mjs';
// PostgreSQL desechable, sin puertos publicados, red ni credenciales de proyecto.
import { pullImage } from "./pull-image.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { cleanInstall, installPlan } from "./erp-install.mjs";

const root = new URL("../../", import.meta.url);
const read = file => readFileSync(new URL(file, root), "utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
const files = (dir, pattern) => readdirSync(new URL(dir, root)).filter(name => pattern.test(name)).sort().map(name => dir + name);
const migrations = files("supabase/migrations/", /\.sql$/);
const tests = files("supabase/tests/", /^(?:librecarga|erp)-[a-z0-9-]+\.sql$/);
assert.ok(migrations.length && tests.length, "Faltan migraciones o pruebas SQL de LibreCarga");
for (const name of ["aislamiento-ci", "cierre-fiscal", "control-contable", "apertura", "documento", "fechas", "fechas-efectivas", "recepcion", "recepcion-segura", "rep-lote", "superadmin"]) {
  assert.ok(tests.includes("supabase/tests/librecarga-" + name + ".sql"), "Falta la prueba de " + name);
}
assert.ok(tests.includes("supabase/tests/erp-contratos-cierre.sql"));
assert.ok(tests.includes("supabase/tests/erp-accesos-fiscales.sql"));
assert.ok(tests.includes("supabase/tests/erp-compatibilidad.sql"));
assert.ok(tests.includes("supabase/tests/erp-integridad.sql"));
assert.ok(tests.includes("supabase/tests/erp-retiro-rpc.sql"));
assert.ok(tests.includes("supabase/tests/erp-cierre-integridad.sql"));
assert.ok(tests.includes("supabase/tests/erp-trazabilidad-cfdi.sql"));
const plan = installPlan();
const [option, output, extra] = process.argv.slice(2);
assert(!option || (option === '--manifest' && output && !extra),'Uso opcional --manifest archivo-nuevo.json');
let manifest;
const base = process.env.BASE_SHA;
if(base && /^[0-9a-f]{40}$/.test(base) && !/^0+$/.test(base)){
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8'});
  for(const file of git('ls-tree','-r','--name-only',base,'supabase/migrations').trim().split('\n').filter(x=>x.endsWith('.sql'))){
    assert.ok(migrations.includes(file) && read(file)===git('show',base+':'+file).replace(/^\uFEFF/,'').replaceAll('\r\n','\n'), 'Cambio histórico: '+file);
  }
}
async function exercise(upgrade){
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", windowsHide: true }).trim();
assert.ok(isLocalDocker(() => docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")), 'Se necesita Docker local');
const image = "public.ecr.aws/supabase/postgres:17.12.0.002";
if (spawnSync("docker", ["image", "inspect", image], { windowsHide: true }).status !== 0) await pullImage(image);
// Los escenarios con ROLLBACK y LOCK NOWAIT requieren controlar qué sesiones
// compiten por tablas. Aislar el mantenimiento sólo en este contenedor efímero.
// La prueba de cierre concurrente conserva las sesiones que crea explícitamente.
const id = docker("run", "-d", "--network", "none", "--pull=never", "-e", "POSTGRES_PASSWORD=ci-local-test-only",
  image, "postgres", "-D", "/etc/postgresql",
  "-c", "config_file=/etc/postgresql/postgresql.conf", "-c", "cron.launch_active_jobs=off", "-c", "autovacuum=off");
assert.match(id, /^[0-9a-f]{64}$/);
function psql(input, file = false, db = "postgres") {
  const result = spawnSync("docker", ["exec", "-i", id, "psql", "-U", "supabase_admin", "-d", db,
    "-XAt", "-v", "ON_ERROR_STOP=1", ...(file ? ["-f", "/tmp/replay.sql"] : [])], { input, encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stdout.slice(-350) + "\n" + result.stderr.slice(-1500));
  return result.stdout.trim();
}
try {
  for (let n = 0; ; n++) {
    if (n === 90) throw Error("PostgreSQL local no arrancó en 90 segundos");
    if (spawnSync("docker", ["exec", id, "pg_isready", "-h", "127.0.0.1", "-U", "supabase_admin"], { windowsHide: true }).status === 0) break;
    await sleep(1000);
  }
  assert.equal(psql("SELECT current_setting('server_version_num')::int/10000, current_setting('cron.launch_active_jobs'), current_setting('autovacuum');"), "17|off|off");
  const sql = plan.map(item => item.sql);
  const dir = mkdtempSync(path.join(tmpdir(), "lp-ci-"));
  try {
    const script = path.join(dir, "replay.sql");
    const boundary = migrations.findIndex(name => name.includes('/20261227000001_'));
    assert.ok(boundary>0);
    const bootstrap = read('scripts/ci/librecarga-bootstrap.sql') + `
      -- La versión 20261126000002 registra su propio identificador en la tabla de ensayo.
      GRANT USAGE ON SCHEMA supabase_migrations TO postgres;
      GRANT SELECT,INSERT ON supabase_migrations.schema_migrations TO postgres;
      ALTER TABLE storage.buckets OWNER TO postgres;
      ALTER TABLE storage.objects OWNER TO postgres;
      CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
      CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
      SET ROLE postgres;
    `;
    if (upgrade) {
      // Reproducir el usuario de conexión de local-replay.mjs del puente.
      const bridge = read('scripts/ci/librecarga-bootstrap.sql') + `
        ALTER TABLE storage.buckets OWNER TO postgres;
        ALTER TABLE storage.objects OWNER TO postgres;
        CREATE SCHEMA puente_test;
      `;
      writeFileSync(script,[bridge,...sql.slice(0,boundary)].join('\n'));
      docker('cp',script,id+':/tmp/replay.sql');
      psql(undefined, true);
      assert.equal(psql("SELECT to_regclass('public.lc_links') IS NULL"),'t');
      // Igual que el puente, crear un documento antes de la actualización.
      // La migración 31 debe conservarlo y detenerse si falta una columna fiscal.
      const legacyDoc = read('scripts/ci/erp-cfdi-base.sql');
      const parity = read(migrations.find(file=>file.includes('/20261229000031_')));
      assert.doesNotMatch(legacyDoc+parity,/^\s*COMMIT\s*;/im);
      const before = 'BEGIN; SET LOCAL ROLE postgres;\n'+legacyDoc;
      assert.throws(()=>psql(before+'ALTER TABLE public.cfdi_documents DROP COLUMN iva_16;\n'+parity+'\nROLLBACK;'),
        /Falta desglose de CFDI históricos/);
      assert.equal(psql(before+parity+"\nSELECT iva_16 FROM public.cfdi_documents WHERE id='qa-base';ROLLBACK;")
        .split(/\r?\n/).at(-2),'16.00');
    }
    const fiscal = migrations.findIndex(name => name.includes('/20261229000037_'));
    assert(fiscal>boundary);
    if (upgrade) {
      writeFileSync(script,sql.slice(boundary,fiscal).join('\n'));
      docker('cp',script,id+':/tmp/replay.sql');
      psql(undefined,true);
      const legacy = read("scripts/ci/erp-fiel-heredada.sql");
      assert.match(legacy,/ROLLBACK;\s*$/i);
      assert.equal(psql(legacy.replace('-- MIGRACION_37',()=>read(migrations[fiscal]))).split(/\r?\n/).at(-1),'ROLLBACK');
      // Una base sin revisión debe detenerse incluso si el cambio de nombre parece menor.
      // Nunca ejecutar COMMIT en los casos negativos.
      const expectRollback = (suffix, fault, message) => {
        const file = migrations.find(file=>file.endsWith(suffix));
        assert(file);
        const body = read(file);
        assert.doesNotMatch(body,/^\s*COMMIT\s*;/im);
        assert.throws(()=>psql('BEGIN; SET LOCAL ROLE postgres;\n'+fault+'\n'+body+'\nROLLBACK;'),message);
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
    }
    writeFileSync(script,(upgrade ? sql.slice(fiscal) : [bootstrap,cleanInstall(plan)]).join('\n'));
    docker("cp", script, id + ":/tmp/replay.sql");
    psql(undefined, true);
  } finally {
    rmSync(dir, { recursive: true });
  }
  console.log(migrations.length, "migraciones aplicadas en PostgreSQL 17.");
  const balances = [];
  for (const file of tests) {
    console.log(file);
    const test = read(file);
    assert.match(test, /ROLLBACK;\s*$/i);
    const result = psql(test.replace(/ROLLBACK;\s*$/i, () => read("scripts/ci/erp-balances.sql")+"\nROLLBACK;")).split(/\r?\n/);
    assert.equal(result.at(-1), "ROLLBACK", "La prueba debe revertir sus datos");
    balances.push([file,result.filter(row => row.startsWith("QA-"))]);
  }
  console.log("Cierre fiscal simultáneo con el bloqueo de diciembre y P13");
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
  console.log("Restauración transaccional de public, auth y storage");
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
  const restored = psql(check, false, db);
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
  return { hash:before, balances };
} finally {
  docker("rm", "-f", "-v", id);
}

}
const clean = await exercise(false);
assert.match(clean.hash,/^[a-f0-9]{32}$/);
const upgrade = await exercise(true);
assert.equal(upgrade.hash,clean.hash,"Diferencia de catálogo entre instalación y actualización");
assert.deepEqual(upgrade.balances, clean.balances, "Diferencia contable entre instalación y actualización");
if (output) writeFileSync(output, JSON.stringify(manifest)+'\n',{ flag: 'wx', mode: 0o600 });
console.log("LibrePaq en Git", tests.length, "suites por ruta y restauración verificada. Falta comparar con la copia externa.");
