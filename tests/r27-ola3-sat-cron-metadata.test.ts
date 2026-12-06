import { afterEach, describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as fflate from 'fflate';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildCronCfdiDocumentRow,
  decryptPrivateKeyIfNeeded,
  resolveSupabaseUrl,
  runSatCronWorker,
  satCronExitCode
} from '../scripts/sat-cron-worker';
import { encryptPrivateKeyIfConfigured } from '../supabase/functions/sat-soap-sync/crypto-helpers';
import { handleVerifyBatch } from '../supabase/functions/sat-status-verify/handlers';
import { ToastProvider } from '../src/context/ToastContext';
import { parseSatMetadataTxt, reconcileSatMetadataWithVault } from '../src/shared/sat-metadata-parser';
import type { CfdiDocument, Company } from '../src/shared/types';
import { SatMetadataReconcileModal } from '../src/views/cfdi/SatMetadataReconcileModal';

const realFetch = globalThis.fetch;
const origEnv = {
  SUPABASE_URL: process.env.SUPABASE_URL,
  VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  FIEL_ENCRYPTION_KEY: process.env.FIEL_ENCRYPTION_KEY
};

afterEach(() => {
  globalThis.fetch = realFetch;
  if (origEnv.SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = origEnv.SUPABASE_URL;
  if (origEnv.VITE_SUPABASE_URL === undefined) delete process.env.VITE_SUPABASE_URL;
  else process.env.VITE_SUPABASE_URL = origEnv.VITE_SUPABASE_URL;
  if (origEnv.SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = origEnv.SUPABASE_SERVICE_ROLE_KEY;
  if (origEnv.FIEL_ENCRYPTION_KEY === undefined) delete process.env.FIEL_ENCRYPTION_KEY;
  else process.env.FIEL_ENCRYPTION_KEY = origEnv.FIEL_ENCRYPTION_KEY;
});

type Row = Record<string, unknown>;

function makeCronSupabaseMock(seed: {
  pendingRequests?: Row[];
  terminatedRequests?: Row[];
  fielCreds?: Row[];
  companies?: Row[];
  periodLocks?: Row[];
  workspaceQuotas?: Row[];
  existingCfdis?: Row[];
  duplicateUuidsOnUpsert?: string[];
}) {
  const tables: Record<string, Row[]> = {
    sat_download_requests: [...(seed.pendingRequests ?? []), ...(seed.terminatedRequests ?? [])],
    fiel_credentials: seed.fielCreds ?? [],
    companies: seed.companies ?? [],
    period_locks: seed.periodLocks ?? [],
    workspace_quotas: seed.workspaceQuotas ?? [],
    cfdi_documents: seed.existingCfdis ?? []
  };
  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  const updates: Array<{ table: string; values: Row; filters: Array<[string, unknown]> }> = [];
  const upserts: Array<{ table: string; rows: Row[]; opts: unknown }> = [];
  const dupSet = new Set(seed.duplicateUuidsOnUpsert ?? []);

  function from(table: string) {
    const filters: Array<[string, unknown]> = [];
    const gteFilters: Array<[string, unknown]> = [];
    const lteFilters: Array<[string, unknown]> = [];
    const gtFilters: Array<[string, number]> = [];
    let mode: 'select' | 'update' | 'upsert' = 'select';
    let updateValues: Row = {};
    let upsertRows: Row[] = [];
    let upsertOpts: unknown = undefined;
    let selectOpts: { count?: string; head?: boolean } | undefined;

    const applyFilter = (): Row[] =>
      (tables[table] || []).filter((row) => {
        const eqOk = filters.every(([k, v]) => (Array.isArray(v) ? v.includes(row[k]) : row[k] === v));
        const gteOk = gteFilters.every(([k, v]) => String(row[k] ?? '') >= String(v));
        const lteOk = lteFilters.every(([k, v]) => String(row[k] ?? '') <= String(v));
        const gtOk = gtFilters.every(([k, v]) => Number(row[k] ?? 0) > v);
        return eqOk && gteOk && lteOk && gtOk;
      });

    const builder = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (mode === 'select') selectOpts = opts;
        return builder;
      },
      update(values: Row) {
        mode = 'update';
        updateValues = values;
        return builder;
      },
      upsert(rows: Row[], opts?: unknown) {
        mode = 'upsert';
        upsertRows = rows;
        upsertOpts = opts;
        return builder;
      },
      eq(k: string, v: unknown) {
        filters.push([k, v]);
        return builder;
      },
      in(k: string, v: unknown[]) {
        filters.push([k, v]);
        return builder;
      },
      gte(k: string, v: unknown) {
        gteFilters.push([k, v]);
        return builder;
      },
      lte(k: string, v: unknown) {
        lteFilters.push([k, v]);
        return builder;
      },
      gt(k: string, v: number) {
        gtFilters.push([k, v]);
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      maybeSingle() {
        const matched = applyFilter();
        return Promise.resolve({ data: matched[0] ?? null, error: null });
      },
      then(resolve: (res: { data: Row[] | null; count?: number; error: null }) => unknown) {
        if (mode === 'update') {
          updates.push({ table, values: updateValues, filters: [...filters] });
          for (const row of applyFilter()) Object.assign(row, updateValues);
          return Promise.resolve({ data: [], error: null }).then(resolve);
        }
        if (mode === 'upsert') {
          upserts.push({ table, rows: upsertRows, opts: upsertOpts });
          const inserted = upsertRows.filter((r) => !dupSet.has(String(r.uuid || '')));
          return Promise.resolve({
            data: inserted.map((r) => ({ id: r.id })),
            error: null
          }).then(resolve);
        }
        const rows = applyFilter();
        if (selectOpts?.head) {
          return Promise.resolve({ data: null, count: rows.length, error: null }).then(resolve);
        }
        return Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve);
      }
    };
    return builder;
  }

  async function rpc(fn: string, params: Record<string, unknown>) {
    rpcCalls.push({ fn, params });
    if (fn === 'claim_sat_download_requests_atomic') {
      const cid = params.p_company_id;
      const rows = (tables.sat_download_requests ?? [])
        .filter((r) => r.company_id === cid && ['ACEPTADA', 'EN_PROCESO'].includes(String(r.estado_solicitud)))
        .map((r) => ({
          id: r.id,
          id_solicitud_sat: r.id_solicitud_sat,
          cfdis_descargados: r.cfdis_descargados ?? 0
        }));
      return { data: rows, error: null };
    }
    return { data: null, error: { code: 'PGRST202', message: 'not found' } };
  }

  return {
    client: { from, rpc } as unknown as SupabaseClient,
    rpcCalls,
    updates,
    upserts
  };
}

const COMPANY: Company = {
  id: 'cmp-r27-3',
  name: 'Operadora R27 SA',
  rfc: 'OPE260101AA1',
  regimenFiscal: '601',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z'
};

describe('Ronda 27 Ola 3 — SAT Cron Worker, AL-02 Edge y Metadata REP 2.0', () => {
  test('1. [CR-02] sat-cron-worker descifra ENC:v1: SHA-256 + fallback legacy y falla rápido sin URL', async () => {
    const cronSrc = readFileSync(resolve(process.cwd(), 'scripts/sat-cron-worker.ts'), 'utf8');
    expect(cronSrc).not.toContain('utrtmhdoknthuitknfro.supabase.co');
    expect(cronSrc).toContain("from '../supabase/functions/sat-soap-sync/crypto-helpers'");
    expect(cronSrc).not.toMatch(/async function decryptPrivateKeyIfNeeded/);

    delete process.env.SUPABASE_URL;
    delete process.env.VITE_SUPABASE_URL;
    expect(resolveSupabaseUrl()).toBe('');
    await expect(runSatCronWorker()).rejects.toThrow(/SUPABASE_URL|VITE_SUPABASE_URL/);

    process.env.FIEL_ENCRYPTION_KEY = 'clave-secreta-r27-para-sha256-32bytes';
    const samplePem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG\n-----END PRIVATE KEY-----';

    // 1a) Cifrado SHA-256 actual (crypto-helpers)
    const shaCipher = await encryptPrivateKeyIfConfigured(samplePem);
    expect(shaCipher.startsWith('ENC:v1:')).toBe(true);
    expect(await decryptPrivateKeyIfNeeded(shaCipher)).toBe(samplePem);

    // 1b) Fallback legacy padEnd(32, '0').slice(0, 32)
    const legacyRawKey = new TextEncoder().encode(
      process.env.FIEL_ENCRYPTION_KEY.padEnd(32, '0').slice(0, 32)
    );
    const legacyCryptoKey = await crypto.subtle.importKey('raw', legacyRawKey, { name: 'AES-GCM' }, false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const legacyCt = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      legacyCryptoKey,
      new TextEncoder().encode(samplePem)
    );
    const legacyPayload = `ENC:v1:${Buffer.from(iv).toString('base64')}:${Buffer.from(new Uint8Array(legacyCt)).toString('base64')}`;
    expect(await decryptPrivateKeyIfNeeded(legacyPayload)).toBe(samplePem);
  });

  test('cron distinguishes an empty queue, contended claims and claim failures', async () => {
    const noFetch = (async () => { throw new Error('Unexpected network call'); }) as unknown as typeof fetch;
    const idle = makeCronSupabaseMock({});
    expect(await runSatCronWorker({ supabase: idle.client, fetchFn: noFetch }))
      .toMatchObject({ outcome: 'idle', claimed: 0, failures: {} });

    const pending = makeCronSupabaseMock({
      pendingRequests: [{ id: 'req-a', company_id: 'company-a', estado_solicitud: 'ACEPTADA' }]
    });
    const mockClient = (rpcResult: object) => ({
      from: pending.client.from,
      rpc: async () => rpcResult
    }) as unknown as SupabaseClient;
    const contended = await runSatCronWorker({
      supabase: mockClient({ data: [], error: null }), fetchFn: noFetch
    });
    expect(contended).toMatchObject({ outcome: 'no_claims', claimed: 0, failures: {} });
    expect(satCronExitCode(contended)).toBe(0);

    const blocked = await runSatCronWorker({
      supabase: mockClient({ data: null, error: { code: 'XX000', message: 'private-source-id' } }),
      fetchFn: noFetch
    });
    expect(blocked).toMatchObject({ outcome: 'blocked', claimed: 0, failures: { claim_failed: 1 } });
    expect(satCronExitCode(blocked)).toBe(1);
    expect(JSON.stringify(blocked)).not.toContain('private-source-id');
  });

  test('cron releases all blocked claims, and missing FIEL encryption does not prevent other companies from waiting on SAT', async () => {
    delete process.env.FIEL_ENCRYPTION_KEY;
    const sensitiveRfc = 'ZZZ010101ZZ9';
    const badCompany = 'company-' + sensitiveRfc;
    const fakeCertificate = Buffer.from('CERT').toString('base64');
    const pending = (companyId: string) => ({
      id: 'internal-' + companyId, company_id: companyId, id_solicitud_sat: 'external-' + companyId,
      estado_solicitud: 'EN_PROCESO'
    });
    const badRequest = pending(badCompany);
    const encrypted = { company_id: badCompany, cer_base64: fakeCertificate,
      private_key_pem: 'ENC:v1:synthetic:synthetic', rfc_titular: sensitiveRfc };
    const invalid = { company_id: 'invalid', cer_base64: fakeCertificate,
      private_key_pem: 'not-a-PEM', rfc_titular: sensitiveRfc };
    const blockedDb = makeCronSupabaseMock({
      pendingRequests: [badRequest, pending('invalid')],
      fielCreds: [encrypted, invalid]
    });
    let calls = 0;
    let verifyBody = '<VerificaSolicitudDescargaResult EstadoSolicitud="2" CodEstatus="5000" />';
    const fetchFn = (async (url: unknown) => {
      calls++;
      return String(url).includes('Autenticacion.svc')
        ? new Response('<AutenticaResult>TEST_TOKEN</AutenticaResult>')
        : new Response(verifyBody);
    }) as unknown as typeof fetch;
    const blocked = await runSatCronWorker({ supabase: blockedDb.client, fetchFn });
    expect(blocked).toMatchObject({ outcome: 'blocked', claimed: 2, processed: 0, waitingAtSat: 0,
      failures: { fiel_encryption_key_missing: 1, fiel_private_key_invalid: 1 } });
    expect(satCronExitCode(blocked)).toBe(1);
    expect(calls).toBe(0);
    expect(blockedDb.updates).toHaveLength(2);
    expect(blockedDb.updates.every((u) => u.values.sync_locked_until === null)).toBe(true);
    expect(JSON.stringify(blocked)).not.toContain(sensitiveRfc);
    expect(JSON.stringify(blocked)).not.toContain('not-a-PEM');

    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const working = { company_id: 'working', cer_base64: fakeCertificate,
      private_key_pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      rfc_titular: 'AAA010101AAA' };
    const pendingDb = makeCronSupabaseMock({ pendingRequests: [pending('working')], fielCreds: [working] });
    const healthy = await runSatCronWorker({ supabase: pendingDb.client, fetchFn });
    expect(healthy).toMatchObject({ outcome: 'ok', claimed: 1, verified: 1, waitingAtSat: 1, failures: {} });
    expect(satCronExitCode(healthy)).toBe(0);

    const mixedDb = makeCronSupabaseMock({
      pendingRequests: [badRequest, pending('working')], fielCreds: [encrypted, working]
    });
    const mixed = await runSatCronWorker({ supabase: mixedDb.client, fetchFn });
    expect(mixed).toMatchObject({ outcome: 'partial', claimed: 2, verified: 1, waitingAtSat: 1,
      failures: { fiel_encryption_key_missing: 1 } });
    expect(satCronExitCode(mixed)).toBe(0);
    expect(calls).toBe(4);

    verifyBody = '<s:Fault>private-response-content</s:Fault>';
    const malformed = await runSatCronWorker({ supabase: pendingDb.client, fetchFn });
    expect(malformed).toMatchObject({ outcome: 'blocked', waitingAtSat: 0, verified: 0,
      failures: { sat_verify_invalid_response: 1 } });
    expect(JSON.stringify(malformed)).not.toContain('private-response-content');
  });

  test('2. [CR-02] estadoSol === "0" renueva token WRAP y mantiene EN_PROCESO (nunca ERROR) tras reclamar con claim_sat_download_requests_atomic', async () => {
    process.env.FIEL_ENCRYPTION_KEY = 'r27-test-key-cron';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const encPem = await encryptPrivateKeyIfConfigured(privPem);

    const mockDb = makeCronSupabaseMock({
      pendingRequests: [
        {
          id: 'req-0',
          company_id: 'cmp-1',
          id_solicitud_sat: 'SOL-EXPIRED-TOKEN',
          estado_solicitud: 'EN_PROCESO',
          cfdis_descargados: 0
        }
      ],
      fielCreds: [
        { company_id: 'cmp-1', cer_base64: Buffer.from('CERT').toString('base64'), private_key_pem: encPem, rfc_titular: 'OPE260101AA1' }
      ],
      companies: [{ id: 'cmp-1', rfc: 'OPE260101AA1', name: 'Operadora R27 SA' }]
    });

    let authCalls = 0;
    let verifyCalls = 0;
    const mockFetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes('Autenticacion.svc')) {
        authCalls++;
        return new Response(`<s:Envelope><AutenticaResult>TOKEN-${authCalls}</AutenticaResult></s:Envelope>`, { status: 200 });
      }
      if (u.includes('VerificaSolicitudDescargaService.svc')) {
        verifyCalls++;
        return new Response('<s:Envelope><VerificaSolicitudDescargaResult EstadoSolicitud="0" CodEstatus="5000" /></s:Envelope>', { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const summary = await runSatCronWorker({ supabase: mockDb.client, fetchFn: mockFetch });
    expect(summary.processed).toBe(1);
    expect(mockDb.rpcCalls.some((c) => c.fn === 'claim_sat_download_requests_atomic')).toBe(true);
    expect(authCalls).toBe(2); // Inicial + renovación por EstadoSolicitud=0
    expect(verifyCalls).toBe(2);

    const reqUpdate = mockDb.updates.find((u) => u.table === 'sat_download_requests' && u.values.estado_solicitud);
    expect(reqUpdate?.values.estado_solicitud).toBe('EN_PROCESO');
    expect(reqUpdate?.values.sync_locked_until).toBeNull();
  });

  test('3. [CR-02] Cron aplica ingest guards (period_locks), persiste 4 columnas CFDI 4.0 y cuenta insertados reales con .select("id")', async () => {
    process.env.FIEL_ENCRYPTION_KEY = 'r27-test-key-cron';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const encPem = await encryptPrivateKeyIfConfigured(privPem);

    const ns = 'xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" xmlns:cartaporte31="http://www.sat.gob.mx/CartaPorte31"';
    const xmlUnlocked = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante ${ns} Version="4.0" Fecha="2026-10-15T12:00:00" TipoDeComprobante="I" SubTotal="100.00" Total="116.00" Moneda="USD" MetodoPago="PUE" FormaPago="03" Exportacion="02">
  <cfdi:InformacionGlobal Periodicidad="01" Meses="10" Año="2026"/>
  <cfdi:Emisor Rfc="OPE260101AA1" Nombre="Operadora R27 SA" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="CLI010101AA1" Nombre="Cliente SA" UsoCFDI="G03" DomicilioFiscalReceptor="06700" RegimenFiscalReceptor="601"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="Flete" ValorUnitario="100" Importe="100" ObjetoImp="02"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <cartaporte31:CartaPorte Version="3.1" IdCCP="CCC12345-1234-4123-8123-123456789012" TranspInternac="No" TotalDistRec="120.5"/>
    <tfd:TimbreFiscalDigital UUID="CFDI-40-OPEN-0001" FechaTimbrado="2026-10-15T12:01:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const xmlLocked = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante ${ns} Version="4.0" Fecha="2026-09-10T12:00:00" TipoDeComprobante="I" SubTotal="200.00" Total="232.00" Moneda="MXN" MetodoPago="PUE" FormaPago="03" Exportacion="01">
  <cfdi:Emisor Rfc="OPE260101AA1" Nombre="Operadora R27 SA" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="CLI010101AA1" Nombre="Cliente SA" UsoCFDI="G03"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="Venta" ValorUnitario="200" Importe="200"/></cfdi:Conceptos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="CFDI-40-LOCKED-0002" FechaTimbrado="2026-09-10T12:01:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;

    const zipBytes = fflate.zipSync({
      'open.xml': new TextEncoder().encode(xmlUnlocked),
      'locked.xml': new TextEncoder().encode(xmlLocked)
    });
    const zipB64 = Buffer.from(zipBytes).toString('base64');

    const mockDb = makeCronSupabaseMock({
      pendingRequests: [
        { id: 'req-3', company_id: 'cmp-1', id_solicitud_sat: 'SOL-ZIP-40', estado_solicitud: 'ACEPTADA', cfdis_descargados: 0 }
      ],
      fielCreds: [
        { company_id: 'cmp-1', cer_base64: Buffer.from('CERT').toString('base64'), private_key_pem: encPem, rfc_titular: 'OPE260101AA1' }
      ],
      companies: [{ id: 'cmp-1', rfc: 'OPE260101AA1', name: 'Operadora R27 SA', organization_id: 'org-1' }],
      periodLocks: [{ company_id: 'cmp-1', ejercicio: 2026, periodo: 9, is_locked: true }]
    });

    const mockFetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes('Autenticacion.svc')) {
        return new Response('<s:Envelope><AutenticaResult>WRAP-OK</AutenticaResult></s:Envelope>', { status: 200 });
      }
      if (u.includes('VerificaSolicitudDescargaService.svc')) {
        return new Response(
          '<s:Envelope><VerificaSolicitudDescargaResult EstadoSolicitud="3" CodEstatus="5000"><IdsPaquetes>PAQ-1</IdsPaquetes></VerificaSolicitudDescargaResult></s:Envelope>',
          { status: 200 }
        );
      }
      if (u.includes('DescargaMasivaService.svc')) {
        return new Response(`<s:Envelope><Paquete>${zipB64}</Paquete></s:Envelope>`, { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const summary = await runSatCronWorker({ supabase: mockDb.client, fetchFn: mockFetch });
    expect(summary.downloadedCfdis).toBe(1);
    expect(mockDb.upserts).toHaveLength(1);
    expect(mockDb.upserts[0]?.rows).toHaveLength(1);

    const savedRow = mockDb.upserts[0]!.rows[0]!;
    expect(savedRow.uuid).toBe('CFDI-40-OPEN-0001');
    expect(savedRow.tipo_cambio_invalido).toBe(true);
    expect(savedRow.exportacion).toBe('02');
    expect(savedRow.informacion_global).toEqual({ periodicidad: '01', meses: '10', anio: '2026' });
    expect(savedRow.carta_porte).toMatchObject({
      version: '3.1',
      idCcp: 'CCC12345-1234-4123-8123-123456789012',
      idCcpValid: true
    });

    const reqUpdate = mockDb.updates.find((u) => u.table === 'sat_download_requests' && u.values.estado_solicitud);
    expect(reqUpdate?.values.estado_solicitud).toBe('PARCIAL');
    expect(reqUpdate?.values.cfdis_descargados).toBe(1);

    // Verifica que buildCronCfdiDocumentRow directo también preserve las 4 columnas
    const direct = buildCronCfdiDocumentRow({
      companyId: 'cmp-1',
      companyRfc: 'OPE260101AA1',
      receptorFallbackName: 'Cliente SA',
      xmlRaw: xmlUnlocked
    });
    expect(direct?.doc.exportacion).toBe('02');
    expect(direct?.doc.tipo_cambio_invalido).toBe(true);
  });

  test('4. [AL-02 Edge] sat-status-verify invoca sync_cfdi_sat_external_status en periodo cerrado cuando SAT difiere y cae seguro si RPC falla', async () => {
    globalThis.fetch = (async () =>
      new Response(
        '<s:Envelope><a:Estado>Cancelado</a:Estado><a:EstatusCancelacion>Cancelado sin aceptación</a:EstatusCancelacion><a:EsCancelable>Cancelable sin aceptación</a:EsCancelable><a:ValidacionEFOS>200</a:ValidacionEFOS></s:Envelope>',
        { status: 200 }
      )) as unknown as typeof fetch;

    const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
    function makeStatusClient(rpcShouldFail: boolean): SupabaseClient {
      return {
        from(table: string) {
          const builder = {
            select() { return builder; },
            eq() { return builder; },
            in() { return builder; },
            then(resolve: (res: { data: Row[]; error: null }) => unknown) {
              if (table === 'cfdi_documents') {
                return Promise.resolve({
                  data: [
                    {
                      id: 'cfdi-locked-1',
                      company_id: 'cmp-1',
                      uuid: 'aaaaaaaa-1111-4111-8111-111111111111',
                      status_sat: 'VIGENTE',
                      poliza_id: 'pol-abierta-o-cerrada',
                      emisor_rfc: 'EMI010101AAA',
                      receptor_rfc: 'OPE260101AA1',
                      total: 1160,
                      xml_raw: '<cfdi:Comprobante Version="4.0" TipoDeComprobante="I" Total="1160.00"/>',
                      tipo_comprobante: 'I',
                      fecha: '2026-03-15T12:00:00Z',
                      fecha_pago: null
                    }
                  ],
                  error: null
                }).then(resolve);
              }
              if (table === 'period_locks') {
                return Promise.resolve({
                  data: [{ company_id: 'cmp-1', ejercicio: 2026, periodo: 3, is_locked: true }],
                  error: null
                }).then(resolve);
              }
              return Promise.resolve({ data: [], error: null }).then(resolve);
            }
          };
          return builder;
        },
        async rpc(fn: string, params: Record<string, unknown>) {
          rpcCalls.push({ fn, params });
          if (rpcShouldFail) {
            return { data: null, error: { message: 'function public.sync_cfdi_sat_external_status does not exist' } };
          }
          return { data: null, error: null };
        }
      } as unknown as SupabaseClient;
    }

    // 4a) RPC exitosa: updated=true, periodLocked=true, cancelledWithPoliza=true + alerta
    const okRes = await handleVerifyBatch(
      makeStatusClient(false),
      { companyId: 'cmp-1', items: [{ cfdiId: 'cfdi-locked-1' }] },
      {}
    );
    const okBody = (await okRes.json()) as {
      results: Array<Record<string, unknown>>;
      alerts: Array<Record<string, unknown>>;
    };
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]).toEqual({
      fn: 'sync_cfdi_sat_external_status',
      params: {
        p_company_id: 'cmp-1',
        p_cfdi_id: 'cfdi-locked-1',
        p_status_sat: 'CANCELADO',
        p_validacion_efos: '200',
        p_es_cancelable: 'Cancelable sin aceptación',
        p_estatus_cancelacion: 'Cancelado sin aceptación'
      }
    });
    expect(okBody.results[0]).toMatchObject({
      ok: true,
      statusSat: 'CANCELADO',
      updated: true,
      periodLocked: true,
      cancelledWithPoliza: true
    });
    expect(okBody.alerts).toHaveLength(1);

    // 4b) RPC falla: fallback seguro informativo sin romper
    const fallbackRes = await handleVerifyBatch(
      makeStatusClient(true),
      { companyId: 'cmp-1', items: [{ cfdiId: 'cfdi-locked-1' }] },
      {}
    );
    const fallbackBody = (await fallbackRes.json()) as { results: Array<Record<string, unknown>> };
    expect(fallbackBody.results[0]).toMatchObject({
      ok: false,
      statusSat: 'CANCELADO',
      updated: false,
      periodLocked: true,
      cancelledWithPoliza: true
    });
    expect(String(fallbackBody.results[0]?.error || '')).toContain('cerrado');
  });

  test('5. [AL-10 + A11y] REP 2.0 con Monto=0 en Metadata SAT concilia MATCHED y modal usa text-slate-600 WCAG AA', () => {
    const header =
      'Uuid~RfcEmisor~NombreEmisor~RfcReceptor~NombreReceptor~RfcPac~FechaEmision~FechaCertificacionSat~Monto~EfectoComprobante~Estatus~FechaCancelacion';
    const txt = [
      header,
      // REP 2.0 vigente con Monto=0 en SAT vs total=11600 en bóveda
      'REP11111-1111-4111-8111-111111111111~PROV010101AA1~Proveedor~OPE260101AA1~Operadora~PAC~2026-10-10~2026-10-10~0.00~P~1~',
      // REP 2.0 cancelado en SAT pero vigente local: debe seguir siendo CANCELLED_IN_SAT_LIVE_IN_VAULT
      'REP22222-2222-4222-8222-222222222222~PROV010101AA1~Proveedor~OPE260101AA1~Operadora~PAC~2026-10-11~2026-10-11~0.00~P~0~2026-10-15',
      // Ingreso normal con Monto=0 en SAT vs total=1160 en bóveda: sigue siendo AMOUNT_MISMATCH
      'ING33333-3333-4333-8333-333333333333~PROV010101AA1~Proveedor~OPE260101AA1~Operadora~PAC~2026-10-12~2026-10-12~0.00~I~1~'
    ].join('\n');

    const { rows } = parseSatMetadataTxt(txt);
    const makeVault = (id: string, uuid: string, tipoComprobante: CfdiDocument['tipoComprobante'], total: number): CfdiDocument => ({
      id,
      companyId: COMPANY.id,
      uuid,
      fecha: '2026-10-10',
      tipoComprobante,
      direction: 'RECIBIDO',
      serie: 'P',
      folio: '1',
      emisorRfc: 'PROV010101AA1',
      emisorNombre: 'Proveedor',
      receptorRfc: COMPANY.rfc,
      receptorNombre: COMPANY.name,
      conceptoPrincipal: 'Pago',
      claveProdServ: '84111506',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: total,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'CP01',
      statusSat: 'VIGENTE',
      polizaId: null,
      polizaFolio: null,
      xmlRaw: ''
    });

    const result = reconcileSatMetadataWithVault(
      rows,
      [
        makeVault('v1', 'REP11111-1111-4111-8111-111111111111', 'P', 11600),
        makeVault('v2', 'REP22222-2222-4222-8222-222222222222', 'P', 5800),
        makeVault('v3', 'ING33333-3333-4333-8333-333333333333', 'I', 1160)
      ],
      COMPANY.rfc
    );

    const byUuid = new Map(result.findings.map((f) => [f.uuid, f.status]));
    expect(byUuid.get('REP11111-1111-4111-8111-111111111111')).toBe('MATCHED');
    expect(byUuid.get('REP22222-2222-4222-8222-222222222222')).toBe('CANCELLED_IN_SAT_LIVE_IN_VAULT');
    expect(byUuid.get('ING33333-3333-4333-8333-333333333333')).toBe('AMOUNT_MISMATCH');

    // A11y WCAG AA: text-slate-600 en "Ausente" y "Sin póliza"
    const modalSrc = readFileSync(resolve(process.cwd(), 'src/views/cfdi/SatMetadataReconcileModal.tsx'), 'utf8');
    const rowSrc = readFileSync(resolve(process.cwd(), 'src/views/cfdi/SatMetadataFindingRow.tsx'), 'utf8');
    const parserSrc = readFileSync(resolve(process.cwd(), 'src/shared/sat-metadata-parser.ts'), 'utf8');
    expect(rowSrc).toContain('<span className="text-slate-600">Ausente</span>');
    expect(rowSrc).toContain('<span className="text-slate-600">Sin póliza</span>');
    expect(modalSrc).not.toContain('text-slate-400');
    expect(rowSrc).not.toContain('text-slate-400');
    expect(modalSrc.split('\n').length).toBeLessThanOrEqual(350);
    expect(rowSrc.split('\n').length).toBeLessThanOrEqual(350);
    expect(parserSrc.split('\n').length).toBeLessThanOrEqual(350);
    expect(modalSrc).not.toMatch(/:\s*any\b/);
    expect(modalSrc).not.toMatch(/\bas\s+any\b/);
    expect(rowSrc).not.toMatch(/:\s*any\b/);
    expect(rowSrc).not.toMatch(/\bas\s+any\b/);

    // Smoke SSR render
    const html = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(SatMetadataReconcileModal, {
          isOpen: true,
          onClose: () => {},
          cfdis: [],
          company: COMPANY
        })
      )
    );
    expect(html).toContain('Conciliador de Metadata SAT (.txt) vs Bóveda ADD');
  });
});
