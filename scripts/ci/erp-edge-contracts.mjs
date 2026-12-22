// Lee copias ya descargadas en <raíz>/<slug>/supabase/functions. Nunca ejecuta las funciones.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync } from 'vite';

const [root] = process.argv.slice(2);
assert(root && process.argv.length===3, 'Falta el directorio con las copias locales');
const deployments = ['admin-delete-workspace','admin-health-monitor','admin-ops','extract-bank-statement',
  'extract-csf','librecarga','onboarding-followup','sat-soap-sync','sat-status-verify','workspace-invites'];
const reviewed = new Set(['accept_organization_invitation','assert_period_unlocked','close_year_poliza_atomic',
  'create_organization_for_company','create_poliza_atomic','import_sat_69b_batch','is_org_member','role_rank',
  'update_poliza_atomic','upsert_demo_fiel_credentials','user_can_write_company','user_has_company_access',
  'admin_delete_company_cascade','admin_delete_workspace_data']);
const matches = [];
const calls = [];
let files = 0;
function inspect(dir,slug) {
  for (const item of readdirSync(dir,{withFileTypes:true})) {
    assert(!item.isSymbolicLink());
    const file = join(dir,item.name);
    if (item.isDirectory()) { inspect(file,slug); continue; }
    if (!/\.[cm]?[jt]sx?$/.test(item.name)) continue;
    files++;
    const {program,errors} = parseSync(file,readFileSync(file,'utf8'));
    assert(!errors.length,'Código no analizable en '+slug);
    function visit(node) {
      if (!node || typeof node!=='object') return;
      const method = node.callee?.property;
      if (node.type==='CallExpression' && node.callee.type==='MemberExpression'
          && (method?.name==='rpc' || method?.value==='rpc')) {
        const [name,args] = node.arguments;
        assert(typeof name?.value==='string','Revisar RPC dinámica en '+slug);
        calls.push([slug,name.value]);
        if (reviewed.has(name.value)) {
          assert(args?.type==='ObjectExpression','Revisar argumentos en '+slug);
          matches.push([slug,name.value,args.properties.map(p=>p.key?.name ?? p.key?.value).sort()]);
        }
      }
      for (const child of Object.values(node)) visit(child);
    }
    visit(program);
  }
}
assert.deepEqual(readdirSync(root).sort(),deployments);
for (const slug of deployments) {
  const folder = join(root,slug,'supabase','functions');
  assert(statSync(join(folder,slug,'index.ts')).isFile());
  inspect(folder,slug);
}
assert.deepEqual(matches.sort(),[
  ['admin-delete-workspace','admin_delete_company_cascade',['p_company_id']],
  ['admin-delete-workspace','admin_delete_workspace_data',['p_target_user_id']],
]);
assert(calls.some(([app,rpc])=>app==='admin-ops' && rpc==='delete_company_cascade'));
assert(calls.some(([app,rpc])=>app==='librecarga' && rpc==='lc_receive'));
console.log({deployments:deployments.length,files,calls:calls.length,matches});
