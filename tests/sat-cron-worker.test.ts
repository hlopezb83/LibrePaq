import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import * as fflate from 'fflate';
import {
  computeSatRetryState,
  fetchSatWithRetry,
  MAX_SAT_RETRIES
} from '../supabase/functions/sat-soap-sync/crypto-helpers';
import { handleCronSweep, handleVerificaDescarga } from '../supabase/functions/sat-soap-sync/handlers';
import { handleCronEnqueueAutoSync } from '../supabase/functions/sat-soap-sync/auto-sync-scheduler';
import type { SupabaseClient } from '../supabase/functions/sat-soap-sync/sat-client';
import { supabase } from '../src/lib/supabase';
import { supabaseCfdi } from '../src/lib/supabase/supabase-cfdi';
import { supabaseSoapDownload } from '../src/lib/supabase/supabase-soap-download';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('MAY-01: SAT SOAP Retry, Backoff, Completed Packages & AMBOS', () => {
  test('computeSatRetryState applies exponential backoff and marks exhausted at MAX_SAT_RETRIES', () => {
    const now = 1_700_000_000_000;
    const first = computeSatRetryState({
      currentRetryCount: 0,
      lastError: 'SAT 503',
      nowMs: now
    });
    expect(first.retry_count).toBe(1);
    expect(first.exhausted).toBe(false);
    expect(first.next_retry_at).toBe(new Date(now + 60_000).toISOString());

    const third = computeSatRetryState({
      currentRetryCount: 2,
      lastError: 'Timeout',
      nowMs: now
    });
    expect(third.retry_count).toBe(3);
    expect(third.exhausted).toBe(false);
    expect(third.next_retry_at).toBe(new Date(now + 4 * 60_000).toISOString());

    const final = computeSatRetryState({
      currentRetryCount: MAX_SAT_RETRIES - 1,
      lastError: 'Permanent failure',
      nowMs: now
    });
    expect(final.retry_count).toBe(MAX_SAT_RETRIES);
    expect(final.exhausted).toBe(true);
    expect(final.next_retry_at).toBeNull();
  });

  test('fetchSatWithRetry retries on 503 and succeeds without retrying on 400', async () => {
    let attempts = 0;
    const okRes = await fetchSatWithRetry(
      'https://example.invalid/sat',
      { method: 'POST' },
      (async () => {
        attempts += 1;
        if (attempts < 3) return new Response('busy', { status: 503 });
        return new Response('ok', { status: 200 });
      }) as unknown as typeof fetch,
      3,
      1
    );
    expect(okRes.status).toBe(200);
    expect(attempts).toBe(3);

    let clientErrAttempts = 0;
    const badRes = await fetchSatWithRetry(
      'https://example.invalid/sat',
      { method: 'POST' },
      (async () => {
        clientErrAttempts += 1;
        return new Response('bad request', { status: 400 });
      }) as unknown as typeof fetch,
      3,
      1
    );
    expect(badRes.status).toBe(400);
    expect(clientErrAttempts).toBe(1);
  });

  test('handleCronSweep sweeps due companies and handleCronEnqueueAutoSync pauses after 3 consecutive errors', async () => {
    const updatedAutoSync: Array<Record<string, unknown>> = [];
    const mockAutoSupabase = {
      from: (table: string) => {
        const builder = {
          select: () => builder,
          update: (fields: Record<string, unknown>) => {
            if (table === 'fiel_credentials') updatedAutoSync.push(fields);
            return builder;
          },
          eq: () => builder,
          lt: () => builder,
          gt: () => builder,
          or: () => builder,
          order: () => builder,
          limit: () => builder,
          maybeSingle: async () => {
            if (table === 'companies') return { data: { rfc: 'TNN180920K71' }, error: null };
            return { data: null, error: null };
          },
          then: (resolve: (v: { data: unknown; error: null }) => unknown) => {
            if (table === 'fiel_credentials') {
              return Promise.resolve({
                data: [
                  {
                    company_id: 'comp_auto_err',
                    rfc_titular: 'TNN180920K71',
                    nombre_titular: 'TRANSPORTES DEL NORTE',
                    valid_to: new Date(Date.now() + 86_400_000).toISOString(),
                    auto_sync_frequency: 'DAILY',
                    last_auto_sync_end_date: null,
                    auto_sync_consecutive_errors: 2
                  }
                ],
                count: 1,
                error: null
              }).then(resolve);
            }
            return Promise.resolve({ data: [], error: null }).then(resolve);
          }
        };
        return builder;
      }
    } as unknown as SupabaseClient;

    const enqueueRes = await handleCronEnqueueAutoSync(mockAutoSupabase, 5, {});
    const enqueueBody = (await enqueueRes.json()) as { ok: boolean; checked: number; paused: number };
    expect(enqueueBody.ok).toBe(true);
    expect(enqueueBody.checked).toBe(1);
    expect(enqueueBody.paused).toBe(1);
    expect(updatedAutoSync[0]?.auto_sync_enabled).toBe(false);
    expect(updatedAutoSync[0]?.auto_sync_consecutive_errors).toBe(3);

    const sweepEmptySupabase = {
      from: () => {
        const b = {
          select: () => b,
          in: () => b,
          or: () => b,
          order: () => b,
          limit: () => b,
          then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(resolve)
        };
        return b;
      }
    } as unknown as SupabaseClient;
    const sweepRes = await handleCronSweep(sweepEmptySupabase, 5, {});
    const sweepBody = (await sweepRes.json()) as { ok: boolean; sweptCompanies: number; summaries: unknown[] };
    expect(sweepBody).toEqual({ ok: true, sweptCompanies: 0, summaries: [] });
  });

  test('handleVerificaDescarga skips already completed_package_ids and resets retry state on completion', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="A" Folio="101" Fecha="2026-10-05T12:00:00" SubTotal="1000.00" Total="1160.00" TipoDeComprobante="I" Moneda="MXN" MetodoPago="PUE" FormaPago="03">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="PROVEEDOR UNO" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="TNN180920K71" Nombre="TRANSPORTES DEL NORTE" UsoCFDI="G03"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Descripcion="Servicio" Importe="1000.00"/></cfdi:Conceptos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="11111111-2222-3333-4444-555555555555"/></cfdi:Complemento>
</cfdi:Comprobante>`;
    const zipBytes = fflate.zipSync({ 'cfdi-2.xml': fflate.strToU8(sampleXml) });
    const zipBase64 = Buffer.from(zipBytes).toString('base64');

    const updates: Array<Record<string, unknown>> = [];
    const downloadedPkgIds: string[] = [];

    const mockSupabase = {
      rpc: async (fnName: string) => {
        if (fnName === 'claim_sat_download_requests_atomic') {
          return {
            data: [
              {
                id: 'req_1',
                id_solicitud_sat: 'SOL-1',
                cfdis_descargados: 10,
                retry_count: 2,
                completed_package_ids: ['PKG_1']
              }
            ],
            error: null
          };
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        const filters: Array<[string, unknown]> = [];
        let updateFields: Record<string, unknown> | null = null;
        const builder = {
          select: () => builder,
          update: (fields: Record<string, unknown>) => {
            updateFields = fields;
            return builder;
          },
          upsert: () => ({
            select: async () => ({ data: [{ id: 'cfdi_1' }], error: null })
          }),
          eq: (k: string, v: unknown) => {
            filters.push([k, v]);
            return builder;
          },
          in: (k: string, v: unknown[]) => {
            filters.push([k, v]);
            return builder;
          },
          gte: () => builder,
          lte: () => builder,
          gt: () => builder,
          order: () => builder,
          limit: () => builder,
          maybeSingle: async () => {
            if (table === 'fiel_credentials') {
              return {
                data: {
                  cer_base64: Buffer.from('C').toString('base64'),
                  private_key_pem: privateKeyPem,
                  rfc_titular: 'TNN180920K71'
                },
                error: null
              };
            }
            if (table === 'companies') {
              return {
                data: { rfc: 'TNN180920K71', name: 'TRANSPORTES DEL NORTE' },
                error: null
              };
            }
            return { data: null, error: null };
          },
          then: (resolve: (v: { data: unknown; count?: number; error: null }) => unknown) => {
            if (updateFields && table === 'sat_download_requests') {
              updates.push(updateFields);
              return Promise.resolve({ data: [], error: null }).then(resolve);
            }
            return Promise.resolve({ data: [], count: 0, error: null }).then(resolve);
          }
        };
        return builder;
      }
    };

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('Autenticacion.svc')) {
        return new Response('<AutenticaResult>TOKEN123</AutenticaResult>', { status: 200 });
      }
      if (target.includes('VerificaSolicitudDescargaService.svc')) {
        return new Response(
          '<VerificaSolicitudDescargaResult CodEstatus="5000" EstadoSolicitud="3" CodigoEstadoSolicitud="5000" NumeroCFDIs="11"><IdsPaquetes>PKG_1</IdsPaquetes><IdsPaquetes>PKG_2</IdsPaquetes></VerificaSolicitudDescargaResult>',
          { status: 200 }
        );
      }
      if (target.includes('DescargaMasivaService.svc')) {
        const bodyStr = String(init?.body || '');
        const match = bodyStr.match(/IdPaquete="([^"]+)"/);
        if (match?.[1]) downloadedPkgIds.push(match[1]);
        return new Response(`<Paquete>${zipBase64}</Paquete>`, { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const res = await handleVerificaDescarga(
      mockSupabase as unknown as SupabaseClient,
      { action: 'verifica-descarga', companyId: 'comp_1' },
      {}
    );
    const body = (await res.json()) as { ok: boolean; results: Array<Record<string, unknown>> };

    expect(body.ok).toBe(true);
    expect(body.results[0]?.numeroCfdis).toBe(1);
    expect(downloadedPkgIds).toEqual(['PKG_2']);
    const finalUpdate = updates.find((u) => u.estado_solicitud === 'TERMINADA');
    expect(finalUpdate).toBeDefined();
    expect(finalUpdate?.completed_package_ids).toEqual(['PKG_1', 'PKG_2']);
    expect(finalUpdate?.retry_count).toBe(0);
    expect(finalUpdate?.next_retry_at).toBeNull();
    expect(finalUpdate?.cfdis_descargados).toBe(11);
    expect(finalUpdate?.sat_numero_cfdis).toBe(11);
  });

  test('supabaseSoapDownload.executeSatSoapDownload splits AMBOS into RECIBIDOS and EMITIDOS in demo mode', async () => {
    const batchSpy = spyOn(supabaseCfdi, 'batchUploadCfdiXmls').mockResolvedValue({
      uploaded: [],
      skippedDuplicates: 0,
      skippedLocked: 0,
      rejectedForeign: 0,
      rejectedErrors: []
    });
    const fromSpy = supabase
      ? spyOn(supabase, 'from').mockImplementation((() => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null })
            })
          }),
          insert: async () => ({ error: null })
        })) as unknown as typeof supabase.from)
      : null;

    try {
      const res = await supabaseSoapDownload.executeSatSoapDownload({
        companyId: 'comp_demo_ambos',
        tipoSolicitud: 'AMBOS',
        fechaInicial: '2026-10-01',
        fechaFinal: '2026-10-15',
        isDemoCompany: true
      });
      expect(res.requestRecords).toBeDefined();
      expect(res.requestRecords?.length).toBe(2);
      expect(res.requestRecords?.map((r) => r.tipoSolicitud)).toEqual(['RECIBIDOS', 'EMITIDOS']);
      expect(res.requestRecord.tipoSolicitud).toBe('RECIBIDOS');
    } finally {
      batchSpy.mockRestore();
      fromSpy?.mockRestore();
    }
  });

  test('handleVerificaDescarga persists retry_count and next_retry_at on HTTP failure in VerificaSolicitudDescarga', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const updates: Array<Record<string, unknown>> = [];

    const mockSupabase = {
      rpc: async (fnName: string) => {
        if (fnName === 'claim_sat_download_requests_atomic') {
          return {
            data: [{ id: 'req_http_err', id_solicitud_sat: 'SOL-ERR', cfdis_descargados: 0, retry_count: 0, completed_package_ids: [] }],
            error: null
          };
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        const filters: Array<[string, unknown]> = [];
        let updateFields: Record<string, unknown> | null = null;
        const builder = {
          select: () => builder,
          update: (fields: Record<string, unknown>) => {
            updateFields = fields;
            return builder;
          },
          eq: (k: string, v: unknown) => {
            filters.push([k, v]);
            return builder;
          },
          in: (k: string, v: unknown[]) => {
            filters.push([k, v]);
            return builder;
          },
          gte: () => builder,
          lte: () => builder,
          gt: () => builder,
          order: () => builder,
          limit: () => builder,
          maybeSingle: async () => {
            if (table === 'fiel_credentials') {
              return {
                data: { cer_base64: Buffer.from('C').toString('base64'), private_key_pem: privateKeyPem, rfc_titular: 'TNN180920K71' },
                error: null
              };
            }
            if (table === 'companies') {
              return { data: { rfc: 'TNN180920K71', name: 'TRANSPORTES DEL NORTE' }, error: null };
            }
            return { data: null, error: null };
          },
          then: (resolve: (v: { data: unknown; count?: number; error: null }) => unknown) => {
            if (updateFields && table === 'sat_download_requests') {
              updates.push(updateFields);
              return Promise.resolve({ data: [], error: null }).then(resolve);
            }
            if (table === 'sat_download_requests') {
              const isOrphanQuery = filters.some(([k, v]) => k === 'estado_solicitud' && v === 'TERMINADA');
              return Promise.resolve({ data: isOrphanQuery ? [] : [{ company_id: 'comp_1' }], error: null }).then(resolve);
            }
            return Promise.resolve({ data: [], count: 0, error: null }).then(resolve);
          }
        };
        return builder;
      }
    };

    globalThis.fetch = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('Autenticacion.svc')) {
        return new Response('<AutenticaResult>TOKEN123</AutenticaResult>', { status: 200 });
      }
      if (target.includes('VerificaSolicitudDescargaService.svc')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const res = await handleVerificaDescarga(
      mockSupabase as unknown as SupabaseClient,
      { action: 'verifica-descarga', companyId: 'comp_1' },
      {}
    );
    const body = (await res.json()) as { ok: boolean; results: unknown[] };

    expect(body.ok).toBe(true);
    expect(body.results).toMatchObject([{ estadoSolicitud: 'EN_PROCESO', numeroCfdis: 0, hadPartialErrors: true }]);
    const retryUpd = updates.find((u) => u.retry_count === 1);
    expect(retryUpd).toBeDefined();
    expect(retryUpd?.estado_solicitud).toBe('EN_PROCESO');
    expect(typeof retryUpd?.next_retry_at).toBe('string');
    expect(String(retryUpd?.last_error)).toContain('HTTP 503');
    expect(retryUpd?.sync_locked_until).toBeNull();
  });
});
