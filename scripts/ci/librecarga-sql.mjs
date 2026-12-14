// PostgreSQL desechable, sin puertos publicados, red ni credenciales de proyecto.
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
const tests = files("supabase/tests/", /^librecarga-[a-z0-9-]+\.sql$/);
assert.ok(migrations.length && tests.length, "Faltan migraciones o pruebas SQL de LibreCarga");
for (const name of ["apertura", "documento", "fechas", "fechas-efectivas", "recepcion", "recepcion-segura", "rep-lote", "superadmin"]) {
  assert.ok(tests.includes("supabase/tests/librecarga-" + name + ".sql"), "Falta la prueba de " + name);
}
checkVersions(migrations);
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", windowsHide: true }).trim();
const endpoint = (process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT) || docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
assert.match(endpoint, /^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i, "Se necesita Docker local");
const id = docker("run", "-d", "--network", "none", "--pull=missing", "-e", "POSTGRES_PASSWORD=ci-local-test-only",
  "public.ecr.aws/supabase/postgres:17.12.0.002", "postgres", "-D", "/etc/postgresql",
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
    writeFileSync(script, [read("scripts/ci/librecarga-bootstrap.sql"), ...sql].join("\n"));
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
} finally {
  docker("rm", "-f", "-v", id);
}
