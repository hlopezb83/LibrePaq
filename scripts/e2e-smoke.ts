import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import puppeteer, { type Page } from 'puppeteer-core';

const PREVIEW_PORT = Number(process.env.E2E_PORT || 4173);
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;
const STEP_TIMEOUT_MS = 20_000;

function resolveBrowserExecutable(): string {
  const fromEnv = process.env.PUPPETEER_EXECUTABLE_PATH?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    'No Chrome/Chromium/Edge executable found. Set PUPPETEER_EXECUTABLE_PATH to run E2E smoke tests.'
  );
}

async function waitForServer(url: string, timeoutMs = 25_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server at ${url} did not become ready within ${timeoutMs}ms`);
}

function buildMinimalCfdiXmlFixture(date: string): string {
  const fecha = date + 'T12:00:00';
  const uuid = '11111111-2222-4333-8444-555555555555';

  return `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="E2E" Folio="9001" Fecha="${fecha}" FormaPago="03" SubTotal="1000.00" Moneda="MXN" Total="1160.00" TipoDeComprobante="I" Exportacion="01" MetodoPago="PUE" LugarExpedicion="64000">
  <cfdi:Emisor Rfc="PRO900101AAA" Nombre="PROVEEDOR E2E SA DE CV" RegimenFiscal="601" />
  <cfdi:Receptor Rfc="CEJ2106158A0" Nombre="COMERCIALIZADORA EJEMPLO SA DE CV" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="G03" />
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="43230000" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicios de consultoria E2E" ValorUnitario="1000.00" Importe="1000.00" ObjetoImp="02">
      <cfdi:Impuestos>
        <cfdi:Traslados>
          <cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160.00" />
        </cfdi:Traslados>
      </cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="160.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160.00" />
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="${uuid}" FechaTimbrado="${fecha}" RfcProvCertif="SAT970701NN3" SelloCFD="SELLO" NoCertificadoSAT="00001000000500000000" SelloSAT="SELLOSAT" />
  </cfdi:Complemento>
</cfdi:Comprobante>`;
}

async function clickButtonByText(page: Page, textMatch: string): Promise<void> {
  await page.waitForFunction(
    (needle) => {
      const buttons = Array.from(document.querySelectorAll('button, [role="tab"]'));
      return buttons.some(
        (el) => el.textContent?.includes(needle) && !(el as HTMLButtonElement).disabled
      );
    },
    { timeout: STEP_TIMEOUT_MS },
    textMatch
  );

  const clicked = await page.evaluate((needle) => {
    const buttons = Array.from(document.querySelectorAll('button, [role="tab"]'));
    const target = buttons.find(
      (el) => el.textContent?.includes(needle) && !(el as HTMLButtonElement).disabled
    ) as HTMLElement | undefined;
    if (!target) return false;
    target.click();
    return true;
  }, textMatch);

  if (!clicked) {
    throw new Error(`Could not find enabled button/tab containing "${textMatch}"`);
  }
}

async function waitForText(page: Page, textMatch: string): Promise<void> {
  await page.waitForFunction(
    (needle) => document.body.innerText.includes(needle),
    { timeout: STEP_TIMEOUT_MS },
    textMatch
  );
}

async function navigateViaSidebar(page: Page, routePath: string): Promise<void> {
  const linkSelector = `a[href="${routePath}"]`;
  const link = await page.waitForSelector(linkSelector, { timeout: STEP_TIMEOUT_MS });
  if (!link) {
    throw new Error(`Sidebar navigation link not found: ${linkSelector}`);
  }
  await link.click();
  await page.waitForFunction(
    (expectedPath) => window.location.pathname === expectedPath,
    { timeout: STEP_TIMEOUT_MS },
    routePath
  );
}

async function reconcilePayment(page: Page, tmpDir: string, date: string, folio: string) {
  await navigateViaSidebar(page, '/fiscal-bancos');
  await clickButtonByText(page, 'Conciliación Bancos');
  await waitForText(page, 'Pago E2E-9001');
  const csv = path.join(tmpDir, 'estado-e2e.csv');
  fs.writeFileSync(csv, 'Fecha,Referencia,Descripcion,Cargo,Abono\n' + date + ',E2E-9001,PAGO PRUEBA E2E,1160.00,0.00\n');
  const input = await page.waitForSelector('input#bank-csv-upload:enabled', { timeout: STEP_TIMEOUT_MS });
  assert.ok(input);
  await input.uploadFile(csv);
  await clickButtonByText(page, 'Importar 1 movimientos');
  const waitForMatch = (status: string) => page.waitForFunction(expected =>
    Array.from(document.querySelectorAll('main tr')).some(row =>
      row.textContent?.includes('Ref. E2E-9001') && row.textContent.includes('$1,160.00') && row.textContent.includes(expected)
    ), { timeout: STEP_TIMEOUT_MS }, status);
  await waitForMatch('Sin Conciliar');
  await clickButtonByText(page, 'Conciliar Automáticamente');
  await waitForMatch('Conciliado (EGRESO #' + folio + ')');
  await clickButtonByText(page, 'Actualizar movimientos');
  await waitForText(page, 'Actualizar movimientos');
  await waitForMatch('Conciliado (EGRESO #' + folio + ')');
}

async function verifyDownloadedXml(page: Page, tmpDir: string, date: string, folio: string) {
  await clickButtonByText(page, 'Pólizas (PL)');
  await page.type('#anexo24-num-orden', 'ABC1234567/01');
  await page.waitForFunction(() =>
    document.querySelector('pre[role=region]')?.textContent?.includes('NumOrden="ABC1234567/01"'),
    { timeout: STEP_TIMEOUT_MS });
  const session = await page.createCDPSession();
  await session.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: tmpDir });
  await clickButtonByText(page, 'Descargar .XML');
  const [year, month] = date.split('-');
  const file = path.join(tmpDir, 'CEJ2106158A0' + year + month + 'PL.xml');
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while (!fs.existsSync(file) && Date.now() < deadline) await sleep(100);
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
  const result = await page.evaluate(contents => {
    const doc = new DOMParser().parseFromString(contents, 'application/xml');
    const attrs = (el: Element, ...keys: string[]) => keys.map(key => el.getAttribute(key));
    const entries = Array.from(doc.getElementsByTagNameNS('*', 'Poliza'))
      .filter(p => p.getAttribute('Concepto')?.includes('E2E-9001'));
    return {
      header: attrs(doc.documentElement, 'RFC', 'Anio', 'Mes', 'Version', 'NumOrden'),
      entries: entries.map(p => attrs(p, 'NumUnIdenPol', 'Fecha')),
      lines: entries.flatMap(p => Array.from(p.children, line => attrs(line, 'NumCta', 'Debe', 'Haber'))),
      links: entries.flatMap(p => Array.from(p.getElementsByTagNameNS('*', 'CompNal'),
        link => attrs(link, 'UUID_CFDI', 'RFC', 'MontoTotal')))
    };
  }, xml);
  assert.deepEqual(result, {
    header: ['CEJ2106158A0', year, month, '1.3', 'ABC1234567/01'],
    entries: [['EGRESO-' + folio, date]],
    lines: [['601-01-003', '1000.00', '0.00'], ['118-01-001', '160.00', '0.00'], ['102-01-001', '0.00', '1160.00']],
    links: [['11111111-2222-4333-8444-555555555555', 'PRO900101AAA', '1160.00']]
  });
}

async function main(): Promise<void> {
  const executablePath = resolveBrowserExecutable();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'librepaq-e2e-'));
  const cfdiXmlPath = path.join(tmpDir, 'cfdi-e2e-9001.xml');
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-15`;
  fs.writeFileSync(cfdiXmlPath, buildMinimalCfdiXmlFixture(date), 'utf8');

  let previewProc: ChildProcess | null = null;
  const runtimeErrors: string[] = [];

  try {
    const isWin = process.platform === 'win32';
    previewProc = spawn(
      isWin ? 'bun.exe' : 'bun',
      ['--bun', 'vite', 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'],
      {
        cwd: process.cwd(),
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' }
      }
    );

    await waitForServer(BASE_URL);

    const browser = await puppeteer.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 1366, height: 860 });
      // Mantener las altas y la analítica de la demo dentro de la vista previa local.
      await page.setRequestInterception(true);
      page.on('request', request => {
        const url = request.url();
        if (url.startsWith(BASE_URL + '/') || /^(data|blob):/.test(url)) void request.continue();
        else void request.respond({ status: 204 });
      });

      page.on('pageerror', (err) => {
        runtimeErrors.push(`pageerror: ${err instanceof Error ? err.message : String(err)}`);
      });
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          runtimeErrors.push(`console.error: ${msg.text()}`);
        }
      });

      // 1. Auth / Guest Demo
      console.log('[E2E] 1/5 Opening landing and activating Guest Demo...');
      await page.goto(BASE_URL, { waitUntil: 'networkidle2', timeout: STEP_TIMEOUT_MS });
      await clickButtonByText(page, 'Explorar Demo en Vivo');
      await page.waitForSelector('#main-content', { timeout: STEP_TIMEOUT_MS });
      await waitForText(page, 'Tablero Fiscal');

      // 2. Carga CFDI & Auto-Póliza
      console.log('[E2E] 2/5 Uploading CFDI 4.0 XML in /add and generating póliza...');
      await navigateViaSidebar(page, '/add');
      const fileInput = await page.waitForSelector('input[type="file"][accept*=".xml"]', {
        timeout: STEP_TIMEOUT_MS
      });
      if (!fileInput) throw new Error('CFDI file input not found on /add');
      await fileInput.uploadFile(cfdiXmlPath);
      await waitForText(page, 'PROVEEDOR E2E SA DE CV');

      // La tabla virtual puede reemplazar la fila mientras calcula las alturas.
      // Esperar a que el botón de la factura importada esté visible y estable.
      await page.locator('button[aria-label="Contabilizar E2E-9001"]')
        .setTimeout(STEP_TIMEOUT_MS)
        .setVisibility('visible')
        .setWaitForStableBoundingBox(true)
        .click();
      const bankInput = await page.waitForSelector('input#auto-counter-account', { visible: true, timeout: STEP_TIMEOUT_MS });
      if (!bankInput) throw Error('Falta la contracuenta bancaria del CFDI');
      if (await bankInput.evaluate(input => input.value !== '')) throw Error('Se eligió un banco sin confirmación');
      await bankInput.click();
      await bankInput.type('102-01-001');
      await bankInput.press('Enter');
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#auto-counter-account')?.value.startsWith('102-01-001 —'), {timeout: STEP_TIMEOUT_MS});
      await clickButtonByText(page, 'Confirmar y Generar Póliza');
      await page.waitForFunction(
        () => !document.body.innerText.includes('Confirmar y Generar Póliza'),
        { timeout: STEP_TIMEOUT_MS }
      );

      // 3. Pólizas verification
      console.log('[E2E] 3/5 Verifying generated balanced póliza in /polizas...');
      await navigateViaSidebar(page, '/polizas');
      await waitForText(page, 'PROVEEDOR E2E SA DE CV');

      const journal = await page.$eval('main', element => element.innerText.replace(/\s+/g, ' '));
      const match = journal.match(/EGRESO #(\d+) [^#]*?Gasto CFDI E2E-9001 [^#]*?Borrador Cuadrada [^#]*?Cargos:\s*\$1,160\.00 Abonos:\s*\$1,160\.00/);
      assert.ok(match?.[1], 'La póliza E2E debe estar en borrador y cuadrar a $1,160.00');

      console.log('[E2E] 4/5 Reconciling the bank withdrawal with the saved journal entry...');
      await reconcilePayment(page, tmpDir, date, match[1]);

      // 5. Reportes & Anexo 24 verification
      console.log('[E2E] 5/5 Verifying Reportes & Anexo 24 v1.3 XML in /reportes...');
      await navigateViaSidebar(page, '/reportes');
      await clickButtonByText(page, 'XML SAT Anexo 24');
      await waitForText(page, 'Generador de Contabilidad Electrónica SAT (Anexo 24 v1.3)');
      await waitForText(page, 'Balanza (BN/BC)');
      await verifyDownloadedXml(page, tmpDir, date, match[1]);

      if (runtimeErrors.length > 0) {
        throw new Error(`Runtime errors detected during E2E smoke test:\n${runtimeErrors.join('\n')}`);
      }

      console.log('[E2E] Smoke suite passed: Demo -> CFDI -> Póliza -> Banco -> Anexo 24');
    } finally {
      await browser.close();
    }
  } finally {
    if (previewProc && !previewProc.killed) {
      previewProc.kill('SIGTERM');
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

await main();
