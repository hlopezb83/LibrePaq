// Inventario reproducible sin conectar a una base. Un indicio se debe revisar en su contexto.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const local = fileURLToPath(new URL('../../', import.meta.url));
const groups = [
  ['diario', /\b(?:polizas|poliza_movements|poliza_id|polizaId|review_status|poliza_en_saldos)\b/i],
  ['catálogo', /\b(?:accounts|account_code|account_id|accountId|accountCode|parent_code|bank_registry\w*|bankId)\b/],
  ['código fijo', /102[-.]01[-.]00[12]|bank_registry_generic|00\[12\]/],
  ['bancos', /\b(?:bank_statement\w*|bank_reconciliation\w*|matched_movement_id|matchedMovementId|bankReconciliation)\b/i],
  ['documentos', /\b(?:cfdi_documents|fiscal_evidence|cfdi_uuid|erp27_bank_evidence|cfdiUuid)\b/i],
  ['cierre', /\b(?:current_year|current_period|cierre_anual|initial_balance|initialBalance|periodo|ejercicio|trialBalance|financialStatements)\b/i],
  ['puente', /\b(?:lc_links|lc_mappings|lc_events|lp_poliza_id|librepaq-sync|erp27_pilot|erp27_mcp\w*)\b/i]
];
const scope = [
  [local, 'LibrePaq', ['src','supabase/functions','supabase/migrations']],
  ...(process.argv[2] ? [[resolve(process.argv[2]),'LibreCarga',['src/features/contabilidad','supabase/functions/librepaq-sync','src/features/embarques/domain']]] : [])
];
function* files(dir) {
  for (const d of readdirSync(dir, { withFileTypes:true }).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    if (d.name === '__tests__' || d.name === 'node_modules' || d.isSymbolicLink()) continue;
    const path = join(dir,d.name);
    if (d.isDirectory()) yield* files(path);
    else if (/\.(?:tsx?|sql|m?js)$/.test(path) && !/\.(test|spec)\./.test(path)) yield path;
  }
}
console.log('ERP\tÁrea\tArchivo\tIndicadores y primera línea\tRevisión');
for (const [root,erp,dirs] of scope) for (const dir of dirs) for (const path of files(join(root,dir))) {
  const body = readFileSync(path,'utf8').split(/\r?\n/);
  const hits = groups.flatMap(([key,rx])=>{
    const i = body.findIndex(line=>rx.test(line));
    return i === -1 ? [] : [key+' '+(i+1)];
  });
  if (hits.length) console.log([erp,dir,relative(root,path).replaceAll('\\','/'),hits.join(' · '),'Por revisar'].join('\t'));
}
