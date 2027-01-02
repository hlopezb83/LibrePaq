// bun scripts/e2e-polizas.ts [dist]   (después de compilar la interfaz)
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import puppeteer, { type Page } from 'puppeteer-core';

const dist = resolve(process.argv[2] || 'dist');
const index = Bun.file(resolve(dist, 'index.html'));
assert(await index.exists(), 'Primero compila la interfaz con bun run build');
const executablePath = [
  process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
].find(p => p && existsSync(p));
assert(executablePath, 'Indica la ruta de Chrome en PUPPETEER_EXECUTABLE_PATH');
const browser = await puppeteer.launch({ executablePath, headless: true });
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/polizas') return new Response(index);
    const file = resolve(dist, '.' + path);
    if (!file.startsWith(dist + sep) || !await Bun.file(file).exists()) return new Response(null, { status: 404 });
    return new Response(Bun.file(file));
  }
});
const errors: string[] = [];
async function openBooks(width: number, height: number) {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.setViewport({ width, height });
  await page.setRequestInterception(true);
  page.on('request', r => {
    if (r.url().startsWith(server.url.origin + '/') || /^(data|blob):/.test(r.url())) void r.continue();
    else void r.abort();
  });
  page.on('pageerror', e => errors.push(String(e)));
  await page.evaluateOnNewDocument(() => localStorage.setItem('librepaq_guest_demo_active', 'true'));
  await page.goto(server.url.origin + '/polizas');
  await page.waitForSelector('#polizas-search');
  await page.evaluate(() => document.fonts.ready.then(() => true));
  return page;
}

async function verifyLayout(page: Page) {
  const add = 'button[title^="Capturar nueva"]';
  await page.waitForSelector(add, { visible: true });
  const label = await page.$eval(add, button => (button as HTMLElement).innerText);
  assert.match(label, /nueva póliza/i);
  assert(await page.$eval(add, button => button.scrollWidth <= button.clientWidth &&
    Array.from(button.querySelectorAll('span')).every(el => el.scrollWidth <= el.clientWidth)));
  await page.waitForSelector('button[aria-label^="Editar"]');
  await page.click('button[aria-label^="Editar"]');
  await page.waitForFunction(() => document.querySelector('dialog[open]')?.textContent?.includes('Dif:'));
  const fits = await page.evaluate(() => {
    const summary = Array.from(document.querySelectorAll('dialog[open] [role="status"]'))
      .find(el => el.textContent?.includes('Dif:'));
    if (!summary || document.documentElement.scrollWidth > innerWidth) return false;
    return ['Cargos:', 'Abonos:', 'Dif:'].every(label => {
      const el = Array.from(summary.querySelectorAll('span')).findLast(s => s.textContent?.includes(label));
      if (!el || !el.offsetHeight) return false;
      const bounds = el.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth && bounds.left >= 0 && bounds.right <= innerWidth;
    });
  });
  if (page.viewport()!.width < 1024) {
    const usable = await page.evaluate(() => {
      const editor = document.querySelector('dialog[open]')!;
      const table = editor.querySelector('.journal-inputs');
      const row = table?.querySelector('tbody tr');
      if (!row || !editor.querySelector('#modal-poliza-title')?.textContent?.match(/Editar .+ \d+.*P\d\d/)) return false;
      const fields = Array.from(row.querySelectorAll('input[aria-label]'));
      return fields.length >= 3 && fields.every(field => {
        const r = field.getBoundingClientRect();
        return !r.width || (r.left >= 0 && r.right <= innerWidth);
      });
    });
    assert(usable, 'Cuenta, importes y periodo visibles sin desplazamiento horizontal');
    const toggle = 'dialog[open] .journal-inputs button[aria-expanded][aria-label^="CFDI"]';
    const aux = 'dialog[open] select[aria-label="UUID CFDI partida 1"]';
    const value = await page.$eval(aux, el => el.value);
    await page.waitForSelector(aux, { hidden: true });
    await page.click(toggle);
    await page.waitForSelector(aux, { visible: true });
    await page.keyboard.press('Space');
    await page.waitForSelector(aux, { hidden: true });
    assert.equal(await page.$eval(aux, el => el.value), value);
  } else {
    await page.waitForSelector('dialog[open] select[aria-label="UUID CFDI partida 1"]', { visible: true });
  }
  assert(fits, '19 · El resumen debe mostrar los tres importes completos');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { hidden: true });
}

async function verifyFocus(page: Page) {
  await page.click('button[title^="Capturar nueva"]');
  await page.waitForFunction(() => document.activeElement?.id === 'pol-concepto');
  const field = 'input[aria-label="Referencia partida 1"]';
  await page.click(field);
  await page.keyboard.type('Prueba');
  const value = await page.$eval(field, el => el.value);
  assert(value.includes('Prueba'), 'La fila no debe interceptar el clic en Referencia');
  for (const cancel of ['Escape', 'Seguir editando']) {
    await page.keyboard.press('Escape');
    const confirm = 'dialog[open] [role="alertdialog"]';
    await page.waitForSelector(confirm, { visible: true });
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    else await page.$eval(confirm, el => Array.from(el.querySelectorAll('button'))
      .find(b => b.innerText === 'Seguir editando')!.click());
    await page.waitForSelector(confirm, { hidden: true });
    await page.waitForFunction(selector => document.activeElement === document.querySelector(selector), {}, field);
    assert.equal(await page.$eval(field, el => el.value), value, '20 · Conservar la captura al volver al campo');
  }
}

async function verifyAccountHint(page: Page) {
  for (const side of ['Cargo', 'Abono']) {
    for (const n of [1, 2]) {
      const field = `input[aria-label="${side} partida ${n}"]`;
      await page.focus(field);
      const visible = await page.$eval(field, el => {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const hint = el.closest('td')?.querySelector('span');
        if (!hint?.innerText.includes(' · ')) return false;
        const bounds = hint.getBoundingClientRect();
        return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth;
      });
      assert(visible, `La cuenta debe permanecer visible en ${side} de la partida ${n}`);
    }
  }
}

async function verifyBankPicker(page: Page) {
  const field = 'input[aria-label="Cuenta contable partida 1"]';
  await page.focus(field);
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => done())));
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await page.keyboard.type('10201');
  await page.waitForFunction(() => document.querySelectorAll('dialog[open] [role="listbox"] [role="option"]').length >= 2);
  await page.keyboard.press('ArrowDown');
  const picker = await page.$eval(field, el => {
    const list = document.getElementById(el.getAttribute('aria-controls')!);
    const active = document.getElementById(el.getAttribute('aria-activedescendant')!);
    const rows = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    return list?.contains(active) && rows.every(row => {
      const r = row.getBoundingClientRect();
      return row.innerText.includes('MXN') && row.innerText.includes('102-01-') &&
        !row.innerText.includes('Vinculada a LibreCarga') && row.scrollHeight <= row.clientHeight &&
        r.left >= 0 && r.right <= innerWidth;
    });
  });
  assert(picker, 'Cuentas bancarias visibles sin sugerir vínculos en la demo');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Referencia partida 1');
  assert(await page.$eval(field, el => {
    const detail = document.getElementById(el.getAttribute('aria-describedby')!);
    return detail?.textContent?.includes('MXN') && detail.scrollWidth <= detail.clientWidth;
  }), 'La moneda y el estado del banco permanecen accesibles después de elegirlo');
}

async function verifyIva(page: Page) {
  const cargo = (n: number) => `input[aria-label="Cargo partida ${n}"]`;
  for (const [n, amount] of [[2, 200], [1, 100]] as const) {
    await page.focus(cargo(n));
    await page.waitForFunction(sel => document.activeElement === document.querySelector(sel), {}, cargo(n));
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => done())));
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.type(String(amount));
    assert.equal(await page.$eval(cargo(n), el => Number((el as HTMLInputElement).value)), amount);
  }
  // Cambiar de campo antes de que se ejecute la selección diferida del buscador.
  const retained = await page.evaluate(async selector => {
    const account = document.querySelector<HTMLInputElement>('input[aria-label="Cuenta contable partida 1"]')!;
    const amount = document.querySelector<HTMLInputElement>(selector)!;
    account.focus();
    amount.focus();
    await new Promise<void>(done => requestAnimationFrame(() => done()));
    return document.activeElement === amount;
  }, cargo(1));
  assert(retained, 'El selector de cuenta no debe recuperar el foco del cargo antes de F4');
  for (const [n, expected] of [[1, 16], [2, 32]] as const) {
    await page.focus(cargo(n));
    await page.waitForFunction(sel => document.activeElement === document.querySelector(sel), {}, cargo(n));
    await page.keyboard.press('F4');
    await page.waitForFunction(idx => document.activeElement?.getAttribute('aria-label') ===
      'Cuenta contable partida ' + idx, {}, n + 2);
    assert.equal(await page.$eval(cargo(n + 2), el => Number((el as HTMLInputElement).value)), expected);
  }
  console.log('04 · F4 calcula $16 y $32 por separado');
}

async function verifyPendingCfdi(page: Page, onlySave = false) {
  const add = 'button[title^="Capturar nueva"]';
  const select = 'select[aria-label="Seleccionar CFDI para asociar a la póliza"]';
  await page.waitForSelector(add, { visible: true });
  await page.click(add);
  await page.waitForSelector(select);
  // La demo deja pendiente el arrendamiento del periodo activo.
  const { uuid, label } = await page.$eval(select, el => {
    const option = el.options[1]!;
    return { uuid: option.value, label: option.text };
  });
  const folio = label.match(/\bARR-3(?:0[1-9]|1[0-2])\b/)?.[0];
  assert(folio, 'El CFDI pendiente debe ser el arrendamiento mensual de la demo');
  await page.select(select, uuid);
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#pol-concepto')?.value);
  await page.keyboard.down('Control');
  await page.keyboard.press('Enter');
  await page.keyboard.up('Control');
  await page.waitForFunction(() => !document.querySelector('dialog[open]') && document.body.innerText.includes('Registrada'));
  const link = 'a[href*="polizaId="]';
  await page.waitForSelector(link, { visible: true });
  assert(await page.$eval(link, el => {
    const r = el.getBoundingClientRect();
    const summary = el.parentElement?.innerText ?? '';
    return el.textContent === 'Ver póliza' && r.left >= 0 && r.right <= innerWidth &&
      summary.includes('Cuadrada') && summary.includes('Aprobada') && !summary.includes('Ratific');
  }), 'Tras guardar se distinguen revisión, cuadre y enlace exacto');
  const savedId = await page.$eval(link, el => new URL((el as HTMLAnchorElement).href).searchParams.get('polizaId'));
  assert(savedId);
  if (onlySave) {
    await page.click(link);
    await page.waitForFunction(() => document.body.innerText.includes('Póliza solicitada'));
    assert.equal(new URL(page.url()).searchParams.get('polizaId'), savedId);
    return;
  }
  await page.click(add);
  await page.waitForSelector('dialog[open] #pol-concepto');
  await page.waitForFunction((selector, value) => {
    const el = document.querySelector<HTMLSelectElement>(selector);
    return !el || !Array.from(el.options).some(o => o.value === value);
  }, {}, select, uuid);
  console.log('14 · El CFDI guardado desaparece del selector sin recargar');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { hidden: true });
  await page.click('a[href="/add"]');
  await page.waitForFunction(expected => document.body.innerText.includes(expected), {}, folio);
  await page.evaluate(expected => {
    const btn = Array.from(document.querySelectorAll<HTMLButtonElement>('button[title^="Ver Representación Impresa"]'))
      .find(b => b.textContent?.trim() === expected);
    if (!btn) throw new Error(`Falta el comprobante ${expected} en la bóveda`);
    btn.click();
  }, folio);
  await page.waitForSelector('#cfdi-prev-tab-POLIZA');
  await page.click('#cfdi-prev-tab-POLIZA');
  await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLButtonElement>('dialog[open] button'))
    .some(b => b.innerText.includes('Abrir póliza en Libros') && !b.disabled));
  await page.evaluate(() => Array.from(document.querySelectorAll<HTMLButtonElement>('dialog[open] button'))
    .find(b => b.innerText.includes('Abrir póliza en Libros'))!.click());
  await page.waitForFunction(expected => document.body.innerText.includes('Póliza vinculada al CFDI') &&
    document.body.innerText.includes(expected), {}, folio);
  assert.equal(new URL(page.url()).searchParams.get('polizaId'), savedId);
  await page.waitForSelector('button[aria-label^="Editar póliza"]', {visible: true});
  assert(await page.evaluate(() => !document.querySelector('#polizas-search') &&
    document.body.innerText.includes('Ver todas las pólizas del periodo activo') &&
    document.body.innerText.includes('Más acciones')), 'La liga exacta debe priorizar la ficha');
  console.log('11 · La liga del CFDI abre su póliza exacta en Libros');
}

try {
  for (const [w, h] of [[350, 680], [691, 598], [1440, 900]] as const) {
    const page = await openBooks(w, h);
    await verifyLayout(page);
    console.log('19 · Botón y totales visibles', w, h);
    await verifyFocus(page);
    await verifyBankPicker(page);
    console.log('20 · Foco restaurado al cancelar por teclado y por botón', w, h);
    if (w < 1024) await verifyAccountHint(page);
    await verifyIva(page);
    await page.close();
  }
  const mobile = await openBooks(350, 680);
  await verifyPendingCfdi(mobile, true);
  await mobile.close();
  const pending = await openBooks(1440, 900);
  await verifyPendingCfdi(pending);
  await pending.close();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.stop(true);
}
