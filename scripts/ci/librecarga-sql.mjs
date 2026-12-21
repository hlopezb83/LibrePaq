// PostgreSQL desechable, sin puertos publicados, red ni credenciales de proyecto.
import { pullImage } from "./pull-image.mjs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { checkVersions, prepareMigration } from "./librecarga-history.mjs";

const root = new URL("../../", import.meta.url);
const read = file => readFileSync(new URL(file, root), "utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
const files = (dir, pattern) => readdirSync(new URL(dir, root)).filter(name => pattern.test(name)).sort().map(name => dir + name);
const migrations = files("supabase/migrations/", /\.sql$/);
const tests = files("supabase/tests/", /^(?:librecarga|erp)-[a-z0-9-]+\.sql$/);
assert.ok(migrations.length && tests.length, "Faltan migraciones o pruebas SQL de LibreCarga");
for (const name of ["aislamiento-ci", "cierre-fiscal", "control-contable", "apertura", "documento", "fechas", "fechas-efectivas", "recepcion", "recepcion-segura", "rep-lote", "superadmin"]) {
  assert.ok(tests.includes("supabase/tests/librecarga-" + name + ".sql"), "Falta la prueba de " + name);
}
checkVersions(migrations);
const pins = JSON.parse(read("scripts/ci/history.json"));
assert.deepEqual(Object.keys(pins), migrations);
for(const file of migrations)assert.equal(createHash("sha256").update(read(file)).digest("hex"),pins[file],file);
const base = process.env.BASE_SHA;
if(base && /^[0-9a-f]{40}$/.test(base) && !/^0+$/.test(base)){
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8'});
  for(const file of git('ls-tree','-r','--name-only',base,'supabase/migrations').trim().split('\n').filter(x=>x.endsWith('.sql'))){
    assert.ok(migrations.includes(file) && read(file)===git('show',base+':'+file).replace(/^\uFEFF/,'').replaceAll('\r\n','\n'), 'Cambio histórico: '+file);
  }
}
async function exercise(upgrade){
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", windowsHide: true }).trim();
const endpoint = (process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT) || docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
assert.match(endpoint, /^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i, "Se necesita Docker local");
const image = "public.ecr.aws/supabase/postgres:17.12.0.002";
if (spawnSync("docker", ["image", "inspect", image], { windowsHide: true }).status !== 0) await pullImage(image);
const id = docker("run", "-d", "--network", "none", "--pull=never", "-e", "POSTGRES_PASSWORD=ci-local-test-only",
  image, "postgres", "-D", "/etc/postgresql",
  "-c", "config_file=/etc/postgresql/postgresql.conf", "-c", "cron.launch_active_jobs=off");
assert.match(id, /^[0-9a-f]{64}$/);
function psql(input, file = false) {
  const result = spawnSync("docker", ["exec", "-i", id, "psql", "-U", "supabase_admin", "-d", "postgres",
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
  assert.equal(psql("SELECT current_setting('server_version_num')::int/10000, current_setting('cron.launch_active_jobs');"), "17|off");
  const sql = migrations.map(file => {
    const { pre, body } = prepareMigration(file, read(file));
    return "\\echo " + file + "\nBEGIN;\n" + pre + "\n" + body + "\nCOMMIT;";
  });
  const dir = mkdtempSync(path.join(tmpdir(), "lp-ci-"));
  try {
    const script = path.join(dir, "replay.sql");
    const boundary = migrations.findIndex(name => name.includes('/20261227000001_'));
    assert.ok(boundary>0);
    const bootstrap = read('scripts/ci/librecarga-bootstrap.sql');
    if (upgrade) {
      writeFileSync(script,[bootstrap,...sql.slice(0,boundary)].join('\n'));
      docker('cp',script,id+':/tmp/replay.sql');
      psql(undefined, true);
      assert.equal(psql("SELECT to_regclass('public.lc_links') IS NULL"),'t');
    }
    writeFileSync(script,(upgrade ? sql.slice(boundary) : [bootstrap,...sql]).join('\n'));
    docker("cp", script, id + ":/tmp/replay.sql");
    psql(undefined, true);
  } finally {
    rmSync(dir, { recursive: true });
  }
  console.log(migrations.length, "migraciones aplicadas en PostgreSQL 17.");
  for (const file of tests) {
    console.log(file);
    assert.equal(psql(read(file)).split(/\r?\n/).at(-1), "ROLLBACK", "La prueba debe revertir sus datos");
  }
  console.log("Cierre fiscal simultáneo con el bloqueo de diciembre y P13");
  assert.equal(psql(read("scripts/ci/cierre-concurrente.sql")).split(/\r?\n/).at(-1), "ROLLBACK");
  return psql("SELECT md5(string_agg(s,E'\\n' ORDER BY s)) FROM (SELECT table_name||column_name||data_type||is_nullable AS s FROM information_schema.columns WHERE table_schema='public' UNION ALL SELECT p.proname||pg_get_function_identity_arguments(p.oid)||p.prosrc||coalesce(p.proacl::text,'') FROM pg_proc p WHERE pronamespace='public'::regnamespace UNION ALL SELECT tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') FROM pg_policies WHERE schemaname='public' UNION ALL SELECT indexdef FROM pg_indexes WHERE schemaname='public') AS catalog");
} finally {
  docker("rm", "-f", "-v", id);
}

}
const clean = await exercise(false);
assert.match(clean,/^[a-f0-9]{32}$/);
assert.equal(await exercise(true),clean,"Los catálogos de instalación limpia y actualización difieren");
console.log("LibrePaq: catálogos equivalentes y",tests.length,"suites transaccionales por modalidad.");
