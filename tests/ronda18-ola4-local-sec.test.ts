import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { db, initDatabase } from '../src/server/db';
import { cfdiRoutes } from '../src/server/routes/cfdi.routes';
import { satRoutes } from '../src/server/routes/sat.routes';
import { accountsRoutes } from '../src/server/routes/accounts.routes';
import { annualTaxRoutes } from '../src/server/routes/annual-tax.routes';
import { companiesRoutes } from '../src/server/routes/companies.routes';
import { polizasRoutes } from '../src/server/routes/polizas.routes';
import { adminRoutes } from '../src/server/routes/admin.routes';
import { resolveRequestActor } from '../src/server/auth-actor';
import { buildSatConsultaCfdiSoapXml, querySatCfdiStatusSoap } from '../src/shared/sat-cfdi-status';
import { insertParsedCfdiRecord } from '../src/server/repositories/cfdi.repo';
import { verifyCfdiStatusViaSatSoap } from '../src/server/repositories/sat-soap-download.service';
import { verifyCfdisSatBatchRepo } from '../src/server/repositories/fiscal.repo';
import {
  decryptFielPrivateKeyPem,
  saveFielCredentialsForCompany
} from '../src/server/repositories/fiel-credentials.repo';
import { generateTestFielCredentials } from '../src/server/sat-soap';
import { restoreCompanyBackupBundle } from '../src/server/repositories/backup-restore.repo';
import {
  assignCompanyAccessRepo,
  getEffectiveCompanyRoleRepo,
  guardSocioSelfChange,
  inviteWorkspaceMemberRepo,
  revokeWorkspaceMemberRepo,
  updateWorkspaceMemberRoleRepo
} from '../src/server/repositories/workspace-members.repo';
import {
  createFixedAssetRecord,
  deleteFixedAssetRecord,
  updateFixedAssetRecord
} from '../src/server/repositories/fixed-assets.repo';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import { createCompanyRecord } from '../src/server/repositories/companies.repo';
import { polizasAndCfdiApi } from '../src/lib/api/polizas-and-cfdi.api';
import type { ParsedCfdiPayload } from '../src/shared/cfdi-xml';

const SUFFIX = crypto.randomUUID().slice(0, 8);
const OWNER_ID = `usr_own_${SUFFIX}`;
const AUX_ID = `usr_aux_${SUFFIX}`;
const AUX_EMAIL = `aux_${SUFFIX}@despacho.test`;
const SUPPORT_ID = `usr_sup_${SUFFIX}`;
let COMP_ID = `comp_r18_${SUFFIX}`;
const COMP_RFC = 'AAA010101AAA';

const OWNER_HEADERS = { 'X-User-Id': OWNER_ID, 'X-User-Email': `owner_${SUFFIX}@despacho.test` };
const AUX_HEADERS = { 'X-User-Id': AUX_ID, 'X-User-Email': AUX_EMAIL };
const SUPPORT_HEADERS = { 'X-User-Id': SUPPORT_ID, 'X-User-Email': `sup_${SUFFIX}@despacho.test` };

function makeJsonReq(headers: Record<string, string>, method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined
  };
}

describe('Ronda 18 / Ola 4 — Local Hono/SQLite Security & Parity', () => {
  beforeAll(() => {
    initDatabase();
    const createdComp = createCompanyRecord({
      name: `Empresa R18 ${SUFFIX}`,
      rfc: COMP_RFC,
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 3,
      userId: OWNER_ID
    });
    COMP_ID = createdComp.id;
    const auxMem = inviteWorkspaceMemberRepo({
      workspaceId: OWNER_ID,
      email: AUX_EMAIL,
      role: 'AUXILIAR',
      invitedBy: OWNER_ID
    });
    db.prepare("UPDATE workspace_members SET user_id = ?, status = 'ACTIVO' WHERE id = ?").run(AUX_ID, auxMem.id);

    const now = new Date().toISOString();
    db.prepare(
      "INSERT OR REPLACE INTO admin_user_overrides (user_id, status, platform_role, updated_at, updated_by) VALUES (?, 'ACTIVO', 'SUPPORT_READONLY', ?, 'test')"
    ).run(SUPPORT_ID, now);
  });

  afterAll(() => {
    db.prepare('DELETE FROM period_locks WHERE company_id = ?').run(COMP_ID);
    db.prepare('DELETE FROM cfdi_documents WHERE company_id = ?').run(COMP_ID);
    db.prepare('DELETE FROM fixed_assets WHERE company_id = ?').run(COMP_ID);
    db.prepare('DELETE FROM fiel_credentials WHERE company_id = ?').run(COMP_ID);
    db.prepare('DELETE FROM workspace_members WHERE workspace_id = ?').run(OWNER_ID);
    db.prepare('DELETE FROM companies WHERE id = ?').run(COMP_ID);
    db.prepare('DELETE FROM admin_user_overrides WHERE user_id = ?').run(SUPPORT_ID);
  });

  it('1. CR-13: POST /cfdis/upload rechaza XML sin TimbreFiscalDigital y insertParsedCfdiRecord respeta period_locks', async () => {
    const unstampedXml = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Fecha="2026-03-10T10:00:00" SubTotal="100.00" Total="116.00" TipoDeComprobante="I" Moneda="MXN"><cfdi:Emisor Rfc="${COMP_RFC}" Nombre="Emisor"/><cfdi:Receptor Rfc="XEXX010101000" Nombre="Receptor"/></cfdi:Comprobante>`;
    const res = await cfdiRoutes.request(
      '/cfdis/upload',
      makeJsonReq(OWNER_HEADERS, 'POST', { companyId: COMP_ID, xmlRaw: unstampedXml })
    );
    expect([400, 409]).toContain(res.status);
    const errBody = (await res.json()) as { error?: string };
    expect(errBody.error || '').toContain('TimbreFiscalDigital');

    setPeriodLock(COMP_ID, 2026, 4, true, 'Cerrado abril');
    const comp = db.query('SELECT * FROM companies WHERE id = ?').get(COMP_ID) as any;
    const parsedPago: ParsedCfdiPayload = {
      uuid: `UUID-LOCK-${SUFFIX}`.toUpperCase(),
      fecha: '2026-03-15',
      fechaPago: '2026-04-05',
      tipoComprobante: 'P',
      serie: 'P',
      folio: '1',
      emisorRfc: COMP_RFC,
      emisorNombre: 'Emisor',
      receptorRfc: 'XAXX010101000',
      receptorNombre: 'Receptor',
      conceptoPrincipal: 'Pago',
      claveProdServ: '84111506',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 100,
      descuento: 0,
      ivaTrasladado: 16,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 116,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'CP01',
      uuidRelacionado: null,
      xmlRaw: '<cfdi:Comprobante/>'
    };
    expect(() =>
      insertParsedCfdiRecord(
        { ...comp, regimenFiscal: comp.regimen_fiscal, codigoPostal: comp.codigo_postal, currentYear: comp.current_year, currentPeriod: comp.current_period },
        parsedPago
      )
    ).toThrow(/PERIOD_LOCKED|candado fiscal/i);
    setPeriodLock(COMP_ID, 2026, 4, false);
  });

  it('2. CR-13 SAT Status Local: tt=0.000000 para Tipo P, literal Total, parseo EstatusCancelacion y persistencia solo SAT_LIVE y periodo abierto', async () => {
    const soapP = buildSatConsultaCfdiSoapXml({
      rfcEmisor: COMP_RFC,
      rfcReceptor: 'XAXX010101000',
      total: 500,
      uuid: 'UUID-P-1',
      tipoComprobante: 'P',
      xmlRaw: '<cfdi:Comprobante TipoDeComprobante="P" Total="0"/>'
    });
    expect(soapP).toContain('tt=0.000000&id=UUID-P-1');

    const soapI = buildSatConsultaCfdiSoapXml({
      rfcEmisor: COMP_RFC,
      rfcReceptor: 'XAXX010101000',
      total: 100,
      uuid: 'UUID-I-1',
      tipoComprobante: 'I',
      xmlRaw: '<cfdi:Comprobante TipoDeComprobante="I" Total="1234.50"/>'
    });
    expect(soapI).toContain('tt=1234.500000&id=UUID-I-1');

    const cfdiId = `cfdi_sat_${SUFFIX}`;
    db.prepare(
      `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, xml_raw)
       VALUES (?, ?, ?, '2026-03-10', 'I', 'EMITIDO', 'A', '1', ?, 'Emisor', 'BBB010101BBB', 'Receptor', 'Serv', '80101500', 'MXN', 1, 100, 0, 16, 0, 0, 116, 'PUE', '03', 'G03', 'VIGENTE', '<cfdi:Comprobante TipoDeComprobante="I" Total="116.00"/>')`
    ).run(cfdiId, COMP_ID, `UUID-SAT-${SUFFIX}`.toUpperCase(), COMP_RFC);

    // En test sin mock de fetch, cae a SANDBOX_CRYPTO (no SAT_LIVE) => NO debe mutar BD
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><ConsultaResponse><ConsultaResult><a:CodigoEstatus>S - Comprobante obtenido</a:CodigoEstatus><a:EsCancelable>Cancelable con aceptación</a:EsCancelable><a:Estado>Cancelado</a:Estado><a:EstatusCancelacion>Cancelado con aceptación</a:EstatusCancelacion><a:ValidacionEFOS>100</a:ValidacionEFOS></ConsultaResult></ConsultaResponse></s:Body></s:Envelope>`,
        { status: 200 }
      )) as unknown as typeof fetch;

    try {
      const liveRes = await querySatCfdiStatusSoap({
        rfcEmisor: COMP_RFC,
        rfcReceptor: 'BBB010101BBB',
        total: 116,
        uuid: `UUID-SAT-${SUFFIX}`.toUpperCase()
      });
      expect(liveRes.modoConsulta).toBe('SAT_LIVE');
      expect(liveRes.estatusCancelacion).toBe('Cancelado con aceptación');

      // R28 AL-11: Con periodo cerrado verifyCfdiStatusViaSatSoap SÍ debe actualizar los 4 campos SAT/EFOS
      setPeriodLock(COMP_ID, 2026, 3, true, 'Cerrado');
      await verifyCfdiStatusViaSatSoap(cfdiId);
      const lockedRow = db
        .query('SELECT status_sat, validacion_efos, es_cancelable, estatus_cancelacion FROM cfdi_documents WHERE id = ?')
        .get(cfdiId) as any;
      expect(lockedRow.status_sat).toBe('CANCELADO');
      expect(lockedRow.validacion_efos).toBe('100_PRESUNTO_O_DEFINITIVO_69B');
      expect(lockedRow.es_cancelable).toBe('Cancelable con aceptación');
      expect(lockedRow.estatus_cancelacion).toBe('Cancelado con aceptación');

      // Con periodo abierto y SAT_LIVE SÍ debe persistir los 4 campos
      setPeriodLock(COMP_ID, 2026, 3, false);
      const batchRes = await verifyCfdisSatBatchRepo(COMP_ID, [cfdiId], OWNER_ID);
      expect(batchRes.updatedCount).toBe(1);
      const openRow = db
        .query('SELECT status_sat, validacion_efos, es_cancelable, estatus_cancelacion FROM cfdi_documents WHERE id = ?')
        .get(cfdiId) as any;
      expect(openRow.status_sat).toBe('CANCELADO');
      expect(openRow.validacion_efos).toBe('100_PRESUNTO_O_DEFINITIVO_69B');
      expect(openRow.es_cancelable).toBe('Cancelable con aceptación');
      expect(openRow.estatus_cancelacion).toBe('Cancelado con aceptación');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('3. CR-13 FIEL SQLite: cifra private_key_pem con AES-256-GCM, valida RFC titular y restringe generate-test', async () => {
    const prevFielKey = process.env.FIEL_ENCRYPTION_KEY;
    const prevAllowTest = process.env.ALLOW_SAT_TEST_FIEL;
    process.env.FIEL_ENCRYPTION_KEY = `secret-fiel-key-${SUFFIX}`;
    process.env.ALLOW_SAT_TEST_FIEL = 'true';
    try {
      const genMatch = generateTestFielCredentials(COMP_RFC, 'Empresa R18', 'Pass1234');
      saveFielCredentialsForCompany(COMP_ID, {
        cerBase64: genMatch.cerBase64,
        keyBase64: genMatch.keyBase64,
        passphrase: 'Pass1234'
      });
      const row = db.query('SELECT private_key_pem FROM fiel_credentials WHERE company_id = ?').get(COMP_ID) as {
        private_key_pem: string;
      };
      expect(row.private_key_pem.startsWith('enc:v1:')).toBe(true);
      expect(row.private_key_pem).not.toContain('BEGIN PRIVATE KEY');
      expect(decryptFielPrivateKeyPem(row.private_key_pem)).toContain('BEGIN PRIVATE KEY');

      const genMismatch = generateTestFielCredentials('ZZZ010101ZZZ', 'Otra Empresa', 'Pass1234');
      expect(() =>
        saveFielCredentialsForCompany(COMP_ID, {
          cerBase64: genMismatch.cerBase64,
          keyBase64: genMismatch.keyBase64,
          passphrase: 'Pass1234'
        })
      ).toThrow(/FIEL_RFC_MISMATCH|no coincide/i);
    } finally {
      if (prevFielKey === undefined) delete process.env.FIEL_ENCRYPTION_KEY;
      else process.env.FIEL_ENCRYPTION_KEY = prevFielKey;
      if (prevAllowTest === undefined) delete process.env.ALLOW_SAT_TEST_FIEL;
      else process.env.ALLOW_SAT_TEST_FIEL = prevAllowTest;
    }

    // Empresa no-demo rechazada con 403
    const resNonDemo = await satRoutes.request(
      '/sat/fiel/generate-test',
      makeJsonReq(OWNER_HEADERS, 'POST', { companyId: COMP_ID, passphrase: 'Test1234' })
    );
    expect(resNonDemo.status).toBe(403);

    // En NODE_ENV=production rechaza con 403
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const resProd = await satRoutes.request(
        '/sat/fiel/generate-test',
        makeJsonReq(OWNER_HEADERS, 'POST', { companyId: COMP_ID, passphrase: 'Test1234' })
      );
      expect(resProd.status).toBe(403);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('4. AL-15: minRole CONTADOR en rutas críticas, preserve user_id en backup, workspace-members y fixed_assets period locks', async () => {
    const accId = `acc_${SUFFIX}`;
    db.prepare(
      "INSERT INTO accounts (id, company_id, code, name, type, nature, level, sat_group_code, is_affectable) VALUES (?, ?, '102-01-099', 'Banco Test', 'ACTIVO', 'DEUDORA', 3, '102.01', 1)"
    ).run(accId, COMP_ID);

    expect((await accountsRoutes.request(`/accounts/${accId}`, { method: 'DELETE', headers: AUX_HEADERS })).status).toBe(403);
    expect((await annualTaxRoutes.request(`/companies/${COMP_ID}/annual-tax`, makeJsonReq(AUX_HEADERS, 'POST', {}))).status).toBe(403);
    expect((await companiesRoutes.request(`/companies/${COMP_ID}/period`, makeJsonReq(AUX_HEADERS, 'PATCH', { currentYear: 2026, currentPeriod: 4 }))).status).toBe(403);
    expect((await companiesRoutes.request(`/companies/${COMP_ID}/backup`, { method: 'GET', headers: AUX_HEADERS })).status).toBe(403);
    expect((await polizasRoutes.request('/polizas/close-year', makeJsonReq(AUX_HEADERS, 'POST', { companyId: COMP_ID }))).status).toBe(403);
    expect((await polizasRoutes.request('/polizas/reclassify-account', makeJsonReq(AUX_HEADERS, 'POST', { companyId: COMP_ID, fromAccountId: accId, toAccountId: accId, ejercicio: 2026 }))).status).toBe(403);

    // Backup restore preserva existingCompany.user_id
    const socioMem = inviteWorkspaceMemberRepo({
      workspaceId: OWNER_ID,
      email: `socio_${SUFFIX}@despacho.test`,
      role: 'SOCIO',
      invitedBy: OWNER_ID
    });
    const SOCIO_ID = `usr_soc_${SUFFIX}`;
    db.prepare("UPDATE workspace_members SET user_id = ?, status = 'ACTIVO' WHERE id = ?").run(SOCIO_ID, socioMem.id);
    const compRow = db.query('SELECT * FROM companies WHERE id = ?').get(COMP_ID) as any;
    restoreCompanyBackupBundle(
      {
        version: '2.1',
        exportedAt: new Date().toISOString(),
        company: {
          id: COMP_ID,
          name: compRow.name,
          rfc: compRow.rfc,
          regimenFiscal: compRow.regimen_fiscal,
          codigoPostal: compRow.codigo_postal,
          maskFormat: compRow.mask_format,
          currentYear: compRow.current_year,
          currentPeriod: compRow.current_period,
          createdAt: compRow.created_at,
          userId: SOCIO_ID
        },
        accounts: [],
        cfdis: [],
        polizas: [],
        thirdParties: [],
        fixedAssets: [],
        periodLocks: [],
        taxParameters: [],
        bankStatementLines: []
      },
      SOCIO_ID
    );
    const afterRestore = db.query('SELECT user_id FROM companies WHERE id = ?').get(COMP_ID) as { user_id: string };
    expect(afterRestore.user_id).toBe(OWNER_ID);

    // workspace-members: CLIENTE_LECTURA ignora roleOverride, ws_demo no accede a empresa real, guardSocioSelfChange
    const cliMem = inviteWorkspaceMemberRepo({
      workspaceId: OWNER_ID,
      email: `cli_${SUFFIX}@despacho.test`,
      role: 'CLIENTE_LECTURA',
      invitedBy: OWNER_ID,
      companyIds: [COMP_ID]
    });
    const CLI_ID = `usr_cli_${SUFFIX}`;
    db.prepare("UPDATE workspace_members SET user_id = ?, status = 'ACTIVO' WHERE id = ?").run(CLI_ID, cliMem.id);
    const assigned = assignCompanyAccessRepo({
      workspaceId: OWNER_ID,
      memberId: cliMem.id,
      companyIds: [COMP_ID],
      roleOverride: 'SOCIO'
    });
    expect(assigned[0]?.roleOverride).toBeNull();
    expect(getEffectiveCompanyRoleRepo(COMP_ID, CLI_ID).role).toBe('CLIENTE_LECTURA');

    const demoMemId = `mem_demo_${SUFFIX}`;
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO workspace_members (id, workspace_id, user_id, email, role, access_scope, status, invited_by, created_at, updated_at) VALUES (?, 'ws_demo', ?, ?, 'CONTADOR', 'RESTRICTED', 'ACTIVO', 'demo', ?, ?)"
    ).run(demoMemId, `usr_demo_${SUFFIX}`, `demo_${SUFFIX}@despacho.test`, now, now);
    db.prepare(
      'INSERT INTO company_member_access (id, company_id, member_id, user_id, role_override, created_at) VALUES (?, ?, ?, ?, NULL, ?)'
    ).run(`cma_demo_${SUFFIX}`, COMP_ID, demoMemId, `usr_demo_${SUFFIX}`, now);
    expect(getEffectiveCompanyRoleRepo(COMP_ID, `usr_demo_${SUFFIX}`).role).toBeNull();
    db.prepare('DELETE FROM workspace_members WHERE id = ?').run(demoMemId);

    expect(guardSocioSelfChange({ user_id: SOCIO_ID, role: 'SOCIO' }, { userId: SOCIO_ID }, 'DEMOTE')).toContain('degradar');
    expect(() =>
      updateWorkspaceMemberRoleRepo(OWNER_ID, socioMem.id, 'CONTADOR', { userId: SOCIO_ID })
    ).toThrow(/degradar/i);
    expect(() =>
      revokeWorkspaceMemberRepo(OWNER_ID, socioMem.id, { userId: SOCIO_ID })
    ).toThrow(/revocar/i);

    // fixed-assets period locks on update & delete
    createFixedAssetRecord(COMP_ID, {
      codigo: 'AF-R18',
      nombre: 'Laptop R18',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-02-10',
      montoOriginalInversion: 30000,
      tasaAnualPct: 30
    });
    const faRow = db.query("SELECT id FROM fixed_assets WHERE company_id = ? AND codigo = 'AF-R18'").get(COMP_ID) as { id: string };
    setPeriodLock(COMP_ID, 2026, 2, true, 'Cerrado feb');
    expect(() => updateFixedAssetRecord(faRow.id, { nombre: 'Editada' })).toThrow(/PERIOD_LOCKED|candado fiscal/i);
    expect(() => deleteFixedAssetRecord(faRow.id)).toThrow(/PERIOD_LOCKED|candado fiscal/i);
    setPeriodLock(COMP_ID, 2026, 2, false);
  });

  it('5. AL-14 & ME-08: ivaRatePct en baja, getSatXml params, assertSupabasePeriodOpen, SUPPORT_READONLY alert guard y fail-closed', async () => {
    // polizasAndCfdiApi.getSatXml envía balanzaLevel y omitZeroAccounts
    const origFetch = globalThis.fetch;
    let capturedUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return new Response(JSON.stringify({ filename: 'test.xml', type: 'balanza', xml: '<Balanza/>' }), { status: 200 });
    }) as unknown as typeof fetch;
    try {
      await polizasAndCfdiApi.getSatXml(COMP_ID, 'balanza', 2026, 3, {
        balanzaLevel: 'N2',
        omitZeroAccounts: true
      });
      expect(capturedUrl).toContain('balanzaLevel=N2');
      expect(capturedUrl).toContain('omitZeroAccounts=true');
    } finally {
      globalThis.fetch = origFetch;
    }

    // fiscal.routes.ts pasa ivaRatePct a retireFixedAssetRecord
    const fiscalSrc = readFileSync(join(import.meta.dir, '..', 'src/server/routes/fiscal.routes.ts'), 'utf8');
    expect(fiscalSrc).toContain('registrarActivosFijos(fiscalRoutes)');
    const assets = readFileSync(join(import.meta.dir, '..', 'src/server/routes/fixed-assets.routes.ts'), 'utf8');
    expect(assets).toContain('ivaRatePct');

    // La fachada fiscal debe conservar tanto el control mensual como los 13 periodos del ajuste anual.
    const paramSrc = readFileSync(join(import.meta.dir, '..', 'src/lib/supabase/supabase-fiscal-parameters.ts'), 'utf8');
    const wpSrc = readFileSync(join(import.meta.dir, '..', 'src/lib/supabase/supabase-fiscal-workpaper.ts'), 'utf8');
    const cfdiSupSrc = readFileSync(join(import.meta.dir, '..', 'src/lib/supabase/supabase-cfdi.ts'), 'utf8');
    expect(wpSrc).toContain('...taxPeriods');
    expect(paramSrc).toContain('await assertSupabasePeriodOpen(payload.companyId, payload.ejercicio, targetPeriod)');
    expect(paramSrc).toContain('p <= 13; p += 1) await assertSupabasePeriodOpen(payload.companyId, payload.ejercicio, p)');
    expect(cfdiSupSrc).toContain('assertSupabasePeriodOpen(');

    // SUPPORT_READONLY no puede resolver alertas
    const alertRes = await adminRoutes.request(
      '/admin/alerts/nonexistent/status',
      makeJsonReq(SUPPORT_HEADERS, 'PATCH', { status: 'resolved' })
    );
    expect(alertRes.status).toBe(403);

    // Fail-closed fuera de test/development cuando faltan SUPABASE_JWT_SECRET / ADMIN_SECRET
    const prevEnv = process.env.NODE_ENV;
    const prevJwt = process.env.SUPABASE_JWT_SECRET;
    const prevAdm = process.env.ADMIN_SECRET;
    process.env.NODE_ENV = 'staging';
    delete process.env.SUPABASE_JWT_SECRET;
    delete process.env.ADMIN_SECRET;
    try {
      const app = new Hono();
      let actorErr: string | null = null;
      app.get('/probe', (c) => {
        actorErr = resolveRequestActor(c).authError;
        return c.json({ ok: true });
      });
      await app.request('/probe', { headers: OWNER_HEADERS });
      expect(actorErr).toBeTruthy();

      const adminFail = await adminRoutes.request('/admin/metrics', {
        headers: { Authorization: 'Bearer librepaq-dev-secret' }
      });
      expect(adminFail.status).toBe(401);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevJwt !== undefined) process.env.SUPABASE_JWT_SECRET = prevJwt;
      if (prevAdm !== undefined) process.env.ADMIN_SECRET = prevAdm;
    }
  });
});
