import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { monthSql, sizes } from './month.ts';
import { loadBridge } from './bridge.mjs';

const [engine,...args] = process.argv.slice(2);
assert(['seed','split','sat','sqlite','postgres'].includes(engine));
const env = { ...process.env, NODE_ENV:'test', PERF_LAB:'optimized', LIBREPAQ_DB_PATH:':memory:',
  VITE_SUPABASE_URL:'http://127.0.0.1:56892', VITE_SUPABASE_ANON_KEY:'' };
for (const key of Object.keys(env)) if (/^(SUPABASE_|SENTRY_|VITE_SENTRY_)/.test(key)) delete env[key];

if (engine !== 'sqlite') await prepareSupabase();
if (engine !== 'seed' && engine !== 'split') {
  const command = engine === 'sat' ? ['scripts/perf/sat-local.mjs'] : ['scripts/perf/measure.ts',engine];
  const result = spawnSync('bun',[...command,...args],{env,stdio:'inherit',windowsHide:true});
  process.exitCode=result.status ?? 1;
}

async function prepareSupabase() {
  const { projects, jwt } = await loadBridge('config');
  const { login, createFixtures } = await loadBridge('fixtures');
  const { sql, docker, net, assertLocalDocker } = await loadBridge('docker');
  projects.lp.gateway=56892;
  assertLocalDocker();
  assert.match(net,/^replay-[a-f0-9]{32}-interno$/);
  assert.equal(docker(['network','inspect','--format','{{.Internal}}',net]).stdout.trim(),'true');
  assert.equal(sql('lp',"SELECT current_setting('cron.launch_active_jobs')"),'off');
  assert.equal(await (await fetch(env.VITE_SUPABASE_URL+'/health',{redirect:'error'})).text(),'puente-local-lp');
  if (engine === 'split') {
    assert.equal(sql('lp',"SELECT count(*) FROM companies WHERE id='pc_empresa_a'"),'1');
    for (const n of sizes) {
      for (let part = 1; part <= 4; part++) {
        const id = 'split_' + n + '_' + part;
        if (sql('lp',"SELECT count(*) FROM companies WHERE id='"+id+"'")==='0') sql('lp',monthSql(n,true,part));
        assert.equal(sql('lp',"SELECT count(*) FROM cfdi_documents WHERE company_id='"+id+"'"),String(n/4));
      }
    }
    sql('lp','ANALYZE public.cfdi_documents; ANALYZE public.polizas; ANALYZE public.poliza_movements;');
  } else if (engine === 'seed') {
    await createFixtures('lp');
    for (const n of sizes) {
      const count=sql('lp',"SELECT count(*) FROM companies WHERE id='perf_"+n+"'");
      if (count === '0') sql('lp',monthSql(n,true));
      assert.equal(sql('lp',"SELECT count(*) FROM cfdi_documents WHERE company_id='perf_"+n+"'"),String(n));
    }
    sql('lp',`INSERT INTO companies(id,name,rfc,regimen_fiscal,codigo_postal,current_year,current_period,user_id,organization_id)
      SELECT 'perf_sat_local','Prueba SAT','OPE280101AA1','601','64000',2026,10,user_id,organization_id
      FROM companies WHERE id='pc_empresa_b' ON CONFLICT (id) DO NOTHING;
      ANALYZE public.cfdi_documents; ANALYZE public.polizas; ANALYZE public.poliza_movements;`);
  } else {
    if (engine === 'postgres') {
      const session = await login('lp','lp-owner');
      env.PERF_LOCAL_TOKEN = env.VITE_SUPABASE_ANON_KEY = session.access_token;
      env.PERF_LOCAL_REFRESH = session.refresh_token;
    }
    if (engine === 'sat') env.PERF_LOCAL_KEY=jwt('service_role');
  }
}
