// Ensamblador local. No lee variables de conexión ni ejecuta SQL.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareMigration, checkVersions } from './librecarga-history.mjs';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n','\n');
const cutoff = '20261229000026';

export function reconcileVersions(files, ledger) {
  const counts = { text:44, normalized:16, no_sql:17, candidate:7, name_conflict:1, remote_only:21, git_only:38 };
  const byId = new Map(ledger.map(row => [row[0], row]));
  assert.equal(byId.size,144);
  assert.equal(ledger.length,144);
  const old = files.filter(f => f.split('/').pop().slice(0,14) <= cutoff);
  assert.equal(old.length,115);
  for (const [version,name,status,pair] of ledger) {
    assert(Object.hasOwn(counts,status) && --counts[status] >= 0, 'Cambio sin revisar en el inventario');
    const inGit = ['git_only','text','normalized','no_sql'].includes(status);
    assert.equal(old.includes('supabase/migrations/'+version+'_'+name+'.sql'), inGit);
    if (pair) {
      assert.equal(byId.get(pair)?.[1],name);
      assert.equal(byId.get(pair)?.[3],version);
    }
  }
  assert(Object.values(counts).every(n => n === 0));
}

export function installPlan() {
  const files = readdirSync(new URL('supabase/migrations/',root))
    .filter(f=>f.endsWith('.sql')).sort().map(f=>'supabase/migrations/'+f);
  checkVersions(files);
  reconcileVersions(files,JSON.parse(read('scripts/ci/erp-history-26.json')));
  const pins = JSON.parse(read('scripts/ci/history.json'));
  assert.deepEqual(files,Object.keys(pins));
  return files.map(file=>{
    const raw = read(file);
    assert.equal(createHash('sha256').update(raw).digest('hex'),pins[file],file);
    const {pre,body} = prepareMigration(file,raw);
    return { file, sql: ['\\echo '+file,'BEGIN;',pre,body,'COMMIT;'].join('\n') };
  });
}

export function cleanInstall(plan) {
  return [
    '\\set ON_ERROR_STOP on',
    "DO $$ BEGIN IF EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','v','m')) OR EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace) THEN RAISE EXCEPTION 'Se requiere una base local vacía'; END IF; END $$;",
    ...plan.map(item => item.sql),
  ].join('\n');
}

// Base desechable de las suites SQL y del ensayo de volumen. El puente usa otro usuario.
export function localInstall(plan) {
  return read('scripts/ci/librecarga-bootstrap.sql') + `
    -- La migración 20261126000002 registra su propio identificador.
    GRANT USAGE ON SCHEMA supabase_migrations TO postgres;
    GRANT SELECT,INSERT ON supabase_migrations.schema_migrations TO postgres;
    ALTER TABLE storage.buckets OWNER TO postgres;
    ALTER TABLE storage.objects OWNER TO postgres;
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
    CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
    SET ROLE postgres;
  ` + cleanInstall(plan);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const plan = installPlan();
  if (process.argv.length === 4 && process.argv[2] === '--local-output') {
    writeFileSync(process.argv[3],cleanInstall(plan),{flag:'wx',mode:0o600});
  } else assert.equal(process.argv.length,2,'Uso opcional --local-output archivo-nuevo.sql');
  console.log(plan.length,'migraciones verificadas. Ningún cambio en la base.');
}
