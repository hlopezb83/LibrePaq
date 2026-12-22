/** Ejecutar con bun --no-env-file scripts/e2e-expediente-fiscal.mjs. Sólo usa SQLite en memoria y un navegador temporal. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { Hono } from 'hono';
import puppeteer from 'puppeteer-core';
import { unzipSync } from 'fflate';

process.env.NODE_ENV = 'test';
process.env.LIBREPAQ_DB_PATH = ':memory:';
process.env.SUPABASE_JWT_SECRET = '';
process.env.VITE_SUPABASE_URL = 'https://ci-mock.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'ci-mock-anon-key-for-unit-tests-only';
const { initDatabase,createCompanyRecord,getTaxParameters } = await import('../src/server/db');
const { db } = await import('../src/server/connection');
const { fiscalRoutes } = await import('../src/server/routes/fiscal.routes');
initDatabase();
const company = createCompanyRecord({ name:'Ejemplo',rfc:'AAA010101AAA',regimenFiscal:'601',
  currentYear:2026,currentPeriod:9,codigoPostal:'06600',userId:'cliente_prueba' });
db.run(`INSERT INTO workspace_members(id,workspace_id,user_id,email,role,status,invited_by,created_at,updated_at)
  VALUES('contador','cliente_prueba','actor_prueba','contador@example.test','CONTADOR','ACTIVO','admin','2026','2026')`);
db.run("INSERT INTO polizas (id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,created_at) VALUES('p',?,'EGRESO',1,'2026-09-01',2026,9,'Pago','2026-09-01')",[company.id]);
for (const [code,dr,cr] of [['119-01-002',40,0],['216-01-002',0,40]]) {
  db.run("INSERT INTO poliza_movements (id,poliza_id,account_id,account_code,account_name,cargo,abono) SELECT ?, 'p',id,code,name,?,? FROM accounts WHERE company_id=? AND code=?",[code,dr,cr,company.id,code]);
}

const build = await Bun.build({
  entrypoints:['./src/views/fiscal-bancos/FiscalDossier.tsx'],target:'browser',format:'esm',
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{ name:'sesion-ficticia', setup(builder) {
    builder.onResolve({filter:/\/(CompanyContext|AuthContext|api-client|supabase)$/},({path})=>({path,namespace:'local'}));
    builder.onLoad({filter:/.*/,namespace:'local'},()=>({loader:'js',contents:[
      'export const useOptionalCompany=()=>({activeCompany:'+JSON.stringify(company)+',effectiveCompanyRole:location.hash==="#cliente"?"CLIENTE_LECTURA":"CONTADOR"});',
      'export const useOptionalAuth=()=>({loading:false,hasAdminAccess:false});',
      'export const apiClient={getFiscalWorkpaper:async()=>({company:{id:'+JSON.stringify(company.id)+'},periodo:9,ejercicio:2026,ivaDefinitivo:{ivaRetenidoPorPagar:40}})};',
      'export const getRequiredSupabase=()=>{throw Error("Sin nube")},isCloudBackendActive=()=>false;'
    ].join('\n')}));
    builder.onLoad({filter:/FiscalDossier\.tsx$/},async ({path})=>({loader:'tsx',contents:
      (await Bun.file(path).text()) + [
        'import {createRoot} from "react-dom/client";',
        'import { QueryClient, QueryClientProvider } from "@tanstack/react-query";',
        'import { setApiAuthUser } from "../../lib/api/api-helpers";',
        'setApiAuthUser({id:location.hash==="#cliente"?"cliente_prueba":"actor_prueba"});',
        'createRoot(document.body).render(<QueryClientProvider client={new QueryClient()}><FiscalDossier companyId="'+company.id+'" year={2026} period={9}/></QueryClientProvider>);'
      ].join('\n')}));
  }}]
});
if (!build.success) throw Error(String(build.logs));
const app = new Hono().route('/api',fiscalRoutes);
app.get('/',c=>c.html('<!doctype html><html lang="es"><meta charset="utf-8"><body><script type="module" src="/app.js"></script></body></html>'));
app.get('/app.js',()=>new Response(build.outputs[0],{headers:{'Content-Type':'text/javascript'}}));
const executablePath = [process.env.PUPPETEER_EXECUTABLE_PATH,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(x=>x && existsSync(x));
const browser = await puppeteer.launch({executablePath,headless:true,args:['--disable-background-networking']});
const server = Bun.serve({port:0,hostname:'127.0.0.1',fetch:app.fetch});
try {
  const page = await browser.newPage();
  const origin = server.url.origin;
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request',r=>r.url().startsWith(origin+'/') ? r.continue() : r.abort());
  page.setDefaultTimeout(5000);
  await page.goto(origin+'/#cliente',{waitUntil:'networkidle0'});
  assert.equal(await page.$('button'),null);
  await page.goto(origin+'/?despacho=1',{waitUntil:'networkidle0'});
  const status = () => page.evaluate(async companyId => (await fetch('/api/fiscal-dossier',{
    method:'POST',headers:{'Content-Type':'application/json','X-User-Id':'actor_prueba'},
    body:JSON.stringify({companyId,month:202609,action:'list'})
  })).status,company.id);
  assert.equal(await status(),403);
  db.run(`INSERT INTO fiscal_staff_accreditations(workspace_id,user_id,approved_by,approved_at,reason)
    VALUES('cliente_prueba','actor_prueba','responsable_prueba',CURRENT_TIMESTAMP,'Asignación ficticia validada')`);
  assert.equal(await status(),200);
  const click = async (name) => {
    await page.waitForFunction(s=>Array.from(document.querySelectorAll('button,summary')).some(b=>b.textContent.includes(s)&&!b.matches(':disabled')),{},name);
    await page.evaluate(s=>Array.from(document.querySelectorAll('button,summary')).find(b=>b.textContent.includes(s)).click(),name);
  };
  await click('Expediente fiscal');
  await click('Consultar documentos');
  const originals = [];
  for (const kind of ['declaration','ack','receipt']) {
    await page.waitForSelector('select');
    await page.select('select',kind);
    const pdf = await browser.newPage();
    await pdf.setContent('<p>AAA010101AAA · F01 · '+kind+' · 40.00</p>');
    const bytes = Buffer.from(await pdf.pdf());
    originals.push(bytes);
    await pdf.close();
    await page.evaluate(({b64,kind})=>{
      const input = document.querySelector('[name=original]');
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],kind+'.pdf',{type:'application/pdf'}));
      input.files = transfer.files;
      const form = input.form;
      for (const [key,value] of Object.entries({rfc:'AAA010101AAA',folio:'F01',reason:'Prueba de cotejo',concepts:'IVA-RET 40.00',filedOn:'2026-10-16',paidOn:'2026-10-16',reference:'BANCO-123'})) {
        const el = form.elements.namedItem(key);
        if (el) el.value=value;
      }
      form.requestSubmit();
    },{b64:bytes.toString('base64'),kind});
    await page.waitForFunction(n=>document.body.innerText.includes(n+' documentos'),{},originals.length);
  }
  assert.deepEqual(getTaxParameters(company.id,2026,10,'actor_prueba').verifiedIva,{});
  await click('Revisar entero');
  await page.evaluate(()=>{
    const form=document.querySelector('[name=origins]').form;
    for (const [key,value] of Object.entries({origins:'UUID-F01 POL-01',reason:'Cotejado en banco y en la cuenta de IVA',deferred:'40',validated:'40',credit:'40'}))
      form.elements.namedItem(key).value=value;
    form.querySelector('input[type=checkbox]').checked=true;
    form.requestSubmit();
  });
  await page.waitForFunction(()=>document.body.innerText.includes('Última aprobación'));
  assert.equal(getTaxParameters(company.id,2026,10,'actor_prueba').verifiedIva[10].credit,4000);
  await page.evaluate(()=>{
    URL.createObjectURL = (blob)=>{ window.exported = blob; return 'blob:local'; };
    HTMLAnchorElement.prototype.click = function(){};
  });
  await click('Descargar ZIP');
  await page.waitForFunction(()=>Boolean(window.exported));
  const zip = unzipSync(Uint8Array.from(await page.evaluate(async()=>[...new Uint8Array(await window.exported.arrayBuffer())])));
  const index = JSON.parse(new TextDecoder().decode(zip['indice.json']));
  assert.equal(index.reviews.length,1);
  for (const original of originals) assert(Object.values(zip).some(content=>original.equals(content)));
  db.run(`UPDATE fiscal_staff_accreditations SET revoked_at=CURRENT_TIMESTAMP
    WHERE workspace_id='cliente_prueba' AND user_id='actor_prueba'`);
  assert.equal(await status(),403);
  assert.equal(getTaxParameters(company.id,2026,10,'actor_prueba').verifiedIva[10].credit,4000);
  assert.deepEqual(errors,[]);
  console.log('OK · acreditación y revocación, 3 originales PDF, revisión, proyección en octubre y ZIP verificado byte a byte.');
} finally {
  server.stop(true);
  await browser.close();
}
