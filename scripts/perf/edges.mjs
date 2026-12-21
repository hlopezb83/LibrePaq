// Simulador de la entrada Deno.serve. Todos los handlers se cargan desde el árbol bajo prueba.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { jwt } from '../../../LibreCarga/scripts/puente/local-config.mjs';
import { assertLocalDocker, sql, net, docker } from '../../../LibreCarga/scripts/puente/local-docker.mjs';

assertLocalDocker();
assert.match(net,/^replay-[a-f0-9]{32}-interno$/);
assert.equal(docker(['network','inspect','--format','{{.Internal}}',net]).stdout.trim(),'true');
assert.equal(sql('lp',"SELECT current_setting('cron.launch_active_jobs')"),'off');
const base = 'http://127.0.0.1:56892';
const env = { SUPABASE_URL:base, SUPABASE_SERVICE_ROLE_KEY:jwt('service_role'),
  SUPABASE_ANON_KEY:jwt('anon'), CRON_SECRET:crypto.randomUUID() };
const raw = globalThis.fetch;
globalThis.fetch = async (req, options) => {
  const url = new URL(req instanceof Request ? req.url : String(req));
  assert.equal(url.origin,base,'Se bloqueó un servicio ajeno al laboratorio');
  return raw(req,{...options,redirect:'error'});
};
const plugin = { name:'local-only', setup(b) {
  b.onResolve({filter:/^(jsr:|npm:)@supabase\/supabase-js@/},()=>({path:require.resolve('@supabase/supabase-js')}));
  b.onResolve({filter:/^npm:(fast-xml-parser|fflate)@/},({path})=>({path:require.resolve(path.slice(4).split('@')[0])}));
}};
const handlers = new Map();
const root = resolve('supabase/functions');
for (const dir of await readdir(root,{withFileTypes:true})) {
  if (!dir.isDirectory() || dir.name.startsWith('_')) continue;
  globalThis.Deno = {env:{get:key=>env[key]},serve:fn=>handlers.set(dir.name,fn)};
  const result = await Bun.build({ entrypoints:[resolve(root,dir.name,'index.ts')],target:'bun',
    external:['node-forge','npm:node-forge@1.4.4'],plugins:[plugin] });
  if (!result.success) throw new AggregateError(result.logs);
  const bundle = URL.createObjectURL(result.outputs[0]);
  try { await import(bundle); } finally { URL.revokeObjectURL(bundle); }
}
assert.equal(handlers.size,9);
for (const [name,run] of handlers) {
  const url = base+'/functions/v1/'+name;
  const preflight = await run(new Request(url,{method:'OPTIONS'}));
  const denied = await run(new Request(url,{method:'POST',body:'{}'}));
  console.log(name,preflight.status,denied.status);
  // LibreCarga recibe llamadas entre servidores y exige credencial también en OPTIONS.
  assert.equal(preflight.status, name === 'librecarga' ? 401 : 200);
  assert([400,401,403,404,405].includes(denied.status));
}
if (process.argv.includes('--serve')) {
  Bun.serve({hostname:'127.0.0.1',port:56900,async fetch(req) {
    const name = new URL(req.url).pathname.split('/')[3];
    if (!['sat-status-verify','workspace-invites'].includes(name) || req.method !== 'POST') return new Response('',{status:404});
    const body = await req.clone().json();
    if (!['CHECK_69B','ACCEPT_PENDING_INVITES','GET_COMPANY_ROLE','LIST_MEMBERS','LIST_COMPANY_AUDIT'].includes(body.action)) {
      return new Response('',{status:403});
    }
    return handlers.get(name)(req);
  }});
  console.log('Funciones locales listas');
}
