import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { createRequire } from 'node:module';
import { login } from '../../../LibreCarga/scripts/puente/local-fixtures.mjs';
import { projects } from '../../../LibreCarga/scripts/puente/local-config.mjs';

const { chromium } = createRequire(resolve('../LibreCarga/package.json'))('playwright');
const origin = 'http://lp.localhost:56898';
const dir = resolve(process.env.PERF_DIST ?? '../LibreCarga/test-results/puente-browser/lp');
const target = 'http://127.0.0.1:56892';
assert.equal(JSON.parse(await readFile(resolve(dir, 'puente-local.json'))).origin, origin);
projects.lp.gateway = 56892;
const reader = process.env.PERF_READER === '1';
const session = await login('lp', reader ? 'lp-owner-b' : 'lp-owner');
const browser = await chromium.launch({ args: ['--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND'] });
const size = Number(process.argv[2] ?? 100000);
assert([500, 3000, 15000, 100000].includes(size));
const paths = (process.argv[3] ?? '/add').split(',');
const width = Number(process.argv[4] || 1440);
const company = 'perf_' + size;
const storage = [{ name: 'sb-lp-auth-token', value: JSON.stringify(session) },
  { name: 'librepaq_company_id_' + session.user.id, value: company }];
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
try {
  for (const path of paths) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 900 },
      timezoneId: 'America/Mexico_City', storageState: { cookies: [], origins: [{origin, localStorage:storage}] } });
    let calls = 0, bytes = 0, assets = 0, peak = 0;
    const errors = [], failed = [];
    await ctx.routeWebSocket('**/*', socket => socket.close());
    await ctx.route('**/*', async r => {
      const req = r.request();
      const u = new URL(req.url());
      if (u.origin !== origin) return r.abort();
      if (/^\/(rest|auth|functions|storage)\//.test(u.pathname)) {
        calls++;
        try {
          const gateway = u.pathname.startsWith('/functions/') ? 'http://127.0.0.1:56900' : target;
          const response = await r.fetch({url:gateway + u.pathname + u.search, maxRedirects:0, timeout:60000});
          bytes += (await response.body()).length;
          if (response.status() >= 400) failed.push([response.status(),u.pathname]);
          return await r.fulfill({response});
        } catch { return r.abort().catch(() => {}); }
      }
      const file = resolve(dir, '.' + u.pathname);
      const resource = file.startsWith(dir + sep) && (await stat(file).catch(()=>null))?.isFile()
        ? file : resolve(dir, 'index.html');
      const body = await readFile(resource);
      assets += body.length;
      return r.fulfill({body, contentType:mime[extname(resource)] ?? 'application/octet-stream'});
    });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const sample = async () => { peak = Math.max(peak,(await cdp.send('Runtime.getHeapUsage')).usedSize); };
    page.setDefaultTimeout(path === '/despacho' ? 100000 : 35000);
    page.on('pageerror', e => errors.push(e.message.slice(0,120)));
    // La espera de Playwright incluye sondeo y, en el tablero, inactividad de red.
    // Registrar también el primer cuadro con el resultado utilizable para el usuario.
    const trackReady = !reader && (path === '/' || path === '/add');
    if (trackReady) await page.addInitScript(() => {
      function check() {
        const target = location.pathname === '/add'
          ? document.querySelector('tr[data-index="0"]')
          : [...document.querySelectorAll('h1,h2')].find(h => h.textContent.includes('Resumen General de Operaciones'));
        if (target?.getClientRects().length) performance.mark('lp-ready');
        else requestAnimationFrame(check);
      }
      requestAnimationFrame(check);
    });
    const start = performance.now();
    try {
      await page.goto(origin + path + '?companyId=' + company, {waitUntil:'domcontentloaded'});
      if (reader && ['/polizas','/add','/despacho'].includes(path)) await page.waitForURL(u => u.pathname === '/reportes');
      if (path === '/despacho' && !reader && !process.env.PERF_LEGACY) {
        await page.getByText('Contabilidad de prueba 100000', { exact: true }).filter({visible:true}).first().waitFor();
      }
      if (path === '/add' && !reader) await page.locator('tr[data-index="0"]').first().waitFor();
      else await page.waitForLoadState('networkidle');
      if (trackReady) await page.waitForFunction(() => performance.getEntriesByName('lp-ready').length > 0);
      const ms = Math.round(performance.now()-start);
      await sample();
      const ready = trackReady ? await page.evaluate(() => performance.getEntriesByName('lp-ready')[0]?.startTime) : undefined;
      if (trackReady) assert(ready > 0, 'No apareció el resultado de ' + path);
      console.log(JSON.stringify({path, ready, landed:new URL(page.url()).pathname, size,width,ms,calls,bytes,assets,peak,failed,errors,
        head:await page.locator('h1,h2').allTextContents().then(a=>a.slice(0,4))}));
      if (reader && ['/polizas','/add','/despacho'].includes(path)) {
        assert.equal(new URL(page.url()).pathname, '/reportes');
      } else if (path === '/despacho' && !process.env.PERF_LEGACY) {
        assert.equal(new URL(page.url()).pathname, '/despacho');
      }
      if (path === '/add' && !reader && !process.env.PERF_LEGACY && process.env.PERF_NAV_ONLY !== '1') {
        const row = n => page.locator('tr[data-index="'+n+'"]');
        const viewport = page.locator('[role="region"]').filter({ has:row(0) }).first();
        await row(0).press('Space');
        await viewport.evaluate(e=>{e.scrollTop=e.scrollHeight;});
        await row(size-1).waitFor();
        await row(size-1).press('Shift+Space');
        await page.locator('button[aria-label^="Deseleccionar '+size+' comprobantes"]').waitFor();
        await row(size-1).evaluate(e=>{e.closest('[role=region]').scrollTop=0;});
        await row(0).waitFor();
        await page.keyboard.press('Escape');
        await row(0).press('Enter');
        await page.getByText(/cfdi:Comprobante/).first().waitFor();
        await page.keyboard.press('Escape');
        await page.getByPlaceholder('Buscar RFC, emisor, concepto o UUID...').fill('00000000-0000-4000-8000-000000000113');
        await page.locator('tr[data-index="0"][aria-label*="113"]').first().waitFor();
        await sample();
        console.log(JSON.stringify({actions:'seleccion, regreso, XML y busqueda',size,peak,calls,bytes,failed,errors}));
      }
      assert.equal(errors.length,0);
      assert.equal(failed.length,0);
    } catch(e) {
      console.error(e.message.slice(0,220),failed,errors,(await page.locator('body').innerText()).slice(0,620));
      process.exitCode=1;
    } finally { await ctx.close(); }
  }
} finally { await browser.close(); }
