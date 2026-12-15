import { afterEach, expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { generateKeyPairSync } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import { generateTestFielCredentials } from '../src/server/fiel-demo-credentials';
import { SAT_TEST_FIEL_RFC } from '../supabase/functions/sat-soap-sync/fiel-crypto';
import { storeFielCredentials } from '../supabase/functions/sat-soap-sync/fiel-store';
import { requestSatDownload } from '../supabase/functions/sat-soap-sync/solicita-service';
import { verifySatDownloads } from '../supabase/functions/sat-soap-sync/verifica-service';
import { parseSatVerificaXmlResponse, resolvePackageOutcomeState } from '../supabase/functions/sat-soap-sync/verifica-outcome';
import type { SupabaseClient } from '../supabase/functions/sat-soap-sync/sat-client';

const originalFetch = globalThis.fetch;
const rfc = SAT_TEST_FIEL_RFC;
const companyId = 'empresa-prueba';
const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const mockCredential = {
  cer_base64: 'MIIBADCCAQA=', rfc_titular: rfc,
  private_key_pem: key.export({ type: 'pkcs8', format: 'pem' }).toString()
};
afterEach(() => { globalThis.fetch = originalFetch; });

function simulateSat(response: string, zip?: string) {
  globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('Autenticacion.svc')) return new Response('<AutenticaResult>TEST</AutenticaResult>');
    if (url.includes('/DescargaMasivaService.svc')) return new Response(`<Paquete>${zip ?? ''}</Paquete>`);
    return new Response(`<Envelope>${response}</Envelope>`);
  }, { preconnect() {} }) as typeof fetch;
}

type Row = Record<string, unknown>;
function localDatabase(affected: number | 'error' = 1, stored: Row = { ...mockCredential }) {
  const writes: Array<{ table: string; row: Row }> = [];
  const db = createClient('http://127.0.0.1:9', 'local', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const table = url.pathname.split('/').pop()!;
      if (table === 'claim_sat_download_requests_atomic') return Response.json([
        { id: 'sol', id_solicitud_sat: 'FOLIO', cfdis_descargados: 0, retry_count: 0, tipo_solicitud: 'RECIBIDOS' }
      ]);
      if (init?.method === 'GET') {
        if (table === 'companies') return Response.json([{ rfc }]);
        if (table === 'fiel_credentials') return Response.json([stored]);
        return Response.json([]);
      }
      const payload = JSON.parse(String(init?.body));
      const rows: Row[] = Array.isArray(payload) ? payload : [payload];
      for (const row of rows) writes.push({ table, row });
      if (affected === 'error') return Response.json({ message: 'Simulación de escritura fallida' }, { status: 400 });
      if (table === 'fiel_credentials') Object.assign(stored, rows[0]);
      if (table === 'cfdi_documents') return Response.json(rows.map(row => ({ id: row.id })));
      return new Response(null, { status: 204, headers: { 'Content-Range': `*/${affected}` } });
    }, { preconnect() {} }) }
  }) as unknown as SupabaseClient;
  return { db, writes };
}

test('El alta de e.firma de prueba guarda la llave cifrada y el indicador que devuelve', async () => {
  const oldKey = process.env.FIEL_ENCRYPTION_KEY;
  process.env.FIEL_ENCRYPTION_KEY = 'prueba-local-sin-secretos';
  try {
    const { db, writes } = localDatabase();
    const passphrase = 'solo-pruebas';
    const files = generateTestFielCredentials(rfc, 'Prueba', passphrase);
    const result = await storeFielCredentials(db, { companyId, passphrase, ...files });
    expect(result).toMatchObject({ ok: true, fielStatus: { hasPrivateKey: true } });
    expect(writes[0]?.row.has_private_key).toBe(true);
    expect(String(writes[0]?.row.private_key_pem).startsWith('ENC:v1:')).toBe(true);
  } finally {
    if (oldKey === undefined) delete process.env.FIEL_ENCRYPTION_KEY;
    else process.env.FIEL_ENCRYPTION_KEY = oldKey;
  }
});

test('Una e.firma histórica se puede reautorizar con contraseña sin volver a cargar archivos', async () => {
  const oldKey = process.env.FIEL_ENCRYPTION_KEY;
  process.env.FIEL_ENCRYPTION_KEY = 'ensayo-local-revalidacion';
  try {
    const passphrase = 'prueba-revalidacion';
    const files = generateTestFielCredentials(rfc, 'Empresa ficticia', passphrase);
    const stored = {
      company_id: companyId, rfc_titular: rfc, has_private_key: false,
      cer_base64: files.cerBase64, key_base64: files.keyBase64,
      auto_sync_enabled: false, auto_sync_frequency: 'DAILY'
    };
    const { db, writes } = localDatabase(1, stored);
    const failed = await storeFielCredentials(db, { companyId, passphrase: 'incorrecta' });
    expect(failed.ok).toBe(false);
    expect(writes).toHaveLength(0);
    expect(stored.has_private_key).toBe(false);
    const saved = await storeFielCredentials(db, { companyId, passphrase });
    expect(saved).toMatchObject({ ok: true, fielStatus: { hasPrivateKey: true } });
    expect(stored.has_private_key).toBe(true);
    expect(stored.auto_sync_enabled).toBe(false);
    expect(stored.auto_sync_frequency).toBe('DAILY');
    expect(writes).toHaveLength(1);
  } finally {
    if (oldKey === undefined) delete process.env.FIEL_ENCRYPTION_KEY;
    else process.env.FIEL_ENCRYPTION_KEY = oldKey;
  }
});

test('La respuesta 5004 sin folio conserva únicamente el ID interno y no genera paquetes', async () => {
  simulateSat('<SolicitaDescargaRecibidosResult CodEstatus="5004"/>');
  const { db, writes } = localDatabase();
  const res = await requestSatDownload(db, {
    companyId, modoEjecucion: 'SAT_LIVE', tipoSolicitud: 'RECIBIDOS',
    fechaInicial: '2025-01-01', fechaFinal: '2025-01-31'
  });
  expect(res.ok).toBe(true);
  expect(writes).toHaveLength(1);
  expect(writes[0]?.row).toMatchObject({
    estado_solicitud: 'TERMINADA', id_solicitud_sat: '', id_paquete_sat: null, next_retry_at: null
  });
  expect(writes[0]?.row.soap_response_xml).not.toContain('IdSolicitud=');
});

for (const affected of [0, 'error'] as const) {
  test(`El verificador no anuncia éxito sin persistencia (${affected})`, async () => {
    simulateSat('<VerificaSolicitudDescargaResult CodEstatus="5000" EstadoSolicitud="3" NumeroCFDIs="0"/>');
    const { db, writes } = localDatabase(affected);
    const result = await verifySatDownloads(db, { companyId });
    expect(writes[0]?.row.estado_solicitud).toBe('TERMINADA');
    expect(result).toMatchObject({ ok: false, status: 500 });
    expect(result).not.toHaveProperty('results');
  });
}

test('Un ZIP con un XML correcto, uno ajeno y uno ilegible deja una descarga parcial', async () => {
  const xml = (dest: string, id: string) => strToU8(`<cfdi:Comprobante TipoDeComprobante="I" Fecha="2025-01-02T12:00:00" Moneda="MXN" SubTotal="10" Total="10">
    <cfdi:Emisor Rfc="AAA010101AAA"/><cfdi:Receptor Rfc="${dest}"/>
    <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${id}"/></cfdi:Complemento></cfdi:Comprobante>`);
  const id = '11111111-1111-1111-1111-111111111111';
  const zip = zipSync({
    'ok.xml': xml(rfc, id), 'ajeno.xml': xml('BBB010101BBB','22222222-2222-2222-2222-222222222222'),
    'roto.xml': strToU8('<sin-timbre/>')
  });
  simulateSat('<VerificaSolicitudDescargaResult EstadoSolicitud="3" NumeroCFDIs="3"><IdsPaquetes>P1</IdsPaquetes></VerificaSolicitudDescargaResult>',
    Buffer.from(zip).toString('base64'));
  const { db, writes } = localDatabase();
  const result = await verifySatDownloads(db, { companyId });
  expect(writes.filter(w => w.table === 'cfdi_documents').map(w => w.row.uuid)).toEqual([id]);
  expect(result).toMatchObject({ ok: true, results: [{ estadoSolicitud: 'PARCIAL', numeroCfdis: 1 }] });
  const saved = writes.find(w => w.table === 'sat_download_requests')?.row;
  expect(saved).toMatchObject({ sat_numero_cfdis: 3, completed_package_ids: [] });
  expect(saved?.mensaje_sat).toMatch(/ilegibles: 1.*ajeno: 1/);
});

test('La conciliación exige el total anunciado, incluidos duplicados y paquetes ya descargados', () => {
  const base = { currentRetryCount: 0, numCfdis: 2, codigoEstadoSol: '5000', totalIngested: 1,
    skippedDuplicatesTotal: 0, skippedLockedTotal: 0, skippedQuotaTotal: 0, totalParsedAll: 1,
    downloadedAnyNonEmptyZip: true, hadAnyPackageError: false, truncatedAtLimitAny: false, allPackagesCompleted: true };
  expect(resolvePackageOutcomeState(base).nuevoEstado).toBe('PARCIAL');
  expect(resolvePackageOutcomeState({ ...base, skippedDuplicatesTotal: 1, totalParsedAll: 2 }).nuevoEstado).toBe('TERMINADA');
  expect(resolvePackageOutcomeState({ ...base, previouslyProcessed: 1 }).nuevoEstado).toBe('TERMINADA');
  expect(resolvePackageOutcomeState({ ...base, previouslyProcessed: 10 }).nuevoEstado).toBe('PARCIAL');
  expect(parseSatVerificaXmlResponse('<VerificaSolicitudDescargaResult EstadoSolicitud="3"/>').faultDetected).toBe(true);
});
