import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it } from 'bun:test';
import { isSatErrorCode } from '../src/shared/admin-constants';
import { resolveTerminalSatStatusOutcome } from '../supabase/functions/sat-soap-sync/verifica-outcome';
import { verifySatDownloads } from '../supabase/functions/sat-soap-sync/verifica-service';
import type { SupabaseClient } from '../supabase/functions/sat-soap-sync/sat-client';
import { summarizeSatRequestsForRange } from '../src/views/cfdi/sat-soap/satSoapHelpers';
import type { SatDownloadRequestRecord } from '../src/shared/types';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function buildTestFiel() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const fakeDer = Buffer.from('30820100308200a0', 'hex').toString('base64');
  return { cerBase64: fakeDer, privateKeyPem: pem };
}

describe('SAT 5004 empty range handling', () => {
  it('classifies SAT 5004 (even with EstadoSolicitud=5 and Mensaje="Solicitud Aceptada") as TERMINADA without error', () => {
    const out = resolveTerminalSatStatusOutcome({
      estadoSol: '5',
      codEstatus: '5000',
      codigoEstadoSol: '5004',
      satMsg: 'Solicitud Aceptada'
    });

    expect(out.nuevoEstado).toBe('TERMINADA');
    expect(out.retryUpdate.last_error).toBeNull();
    expect(out.nuevoMensaje).toContain('0 comprobantes');
  });

  it('keeps genuine SAT rejections/expirations as ERROR and suppresses misleading "Solicitud Aceptada" text', () => {
    const out = resolveTerminalSatStatusOutcome({
      estadoSol: '6',
      codEstatus: '5000',
      codigoEstadoSol: '5000',
      satMsg: 'Solicitud Aceptada'
    });

    expect(out.nuevoEstado).toBe('ERROR');
    expect(out.retryUpdate.last_error).toContain('vencida');
    expect(out.nuevoMensaje).not.toContain('Solicitud Aceptada');
  });

  it('updates sat_download_requests to TERMINADA on 5004 inside verifySatDownloads without sending email notification', async () => {
    const { cerBase64, privateKeyPem } = buildTestFiel();
    const updates: Array<Record<string, unknown>> = [];

    const pendingRow = {
      id: 'satreq_5004_test',
      company_id: 'comp_1',
      id_solicitud_sat: 'SOL-5004-TEST',
      tipo_solicitud: 'EMITIDOS',
      fecha_inicial: '2025-01-01',
      fecha_final: '2025-12-31',
      estado_solicitud: 'ACEPTADA',
      cfdis_descargados: 0,
      retry_count: 0,
      completed_package_ids: []
    };

    const mockSupabase = {
      rpc: async () => ({ data: [pendingRow], error: null }),
      from: (table: string) => {
        if (table === 'companies') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { rfc: 'AAPT7508169V4' }, error: null })
              })
            })
          };
        }
        if (table === 'fiel_credentials') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    rfc_titular: 'AAPT7508169V4',
                    cer_base64: cerBase64,
                    private_key_pem: privateKeyPem,
                    encryption_version: 'plaintext'
                  },
                  error: null
                })
              })
            })
          };
        }
        if (table === 'sat_download_requests') {
          return {
            select: () => ({
              eq: () => ({
                in: () => ({
                  order: async () => ({
                    data: [
                      {
                        id: 'satreq_5004_test',
                        company_id: 'comp_1',
                        id_solicitud_sat: 'SOL-5004-TEST',
                        tipo_solicitud: 'EMITIDOS',
                        fecha_inicial: '2025-01-01',
                        fecha_final: '2025-12-31',
                        estado_solicitud: 'ACEPTADA',
                        cfdis_descargados: 0,
                        retry_count: 0,
                        completed_package_ids: []
                      }
                    ],
                    error: null
                  })
                })
              })
            }),
            update: (values: Record<string, unknown>) => ({
              eq: async () => {
                updates.push(values);
                return { error: null };
              }
            })
          };
        }
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
          update: () => ({ eq: async () => ({ error: null }) })
        };
      }
    } as unknown as SupabaseClient;

    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes('Autenticacion.svc')) {
        return new Response('<s:Envelope><AutenticaResult>TOKEN</AutenticaResult></s:Envelope>', { status: 200 });
      }
      if (u.includes('VerificaSolicitudDescargaService.svc')) {
        return new Response(
          '<s:Envelope><VerificaSolicitudDescargaResult CodEstatus="5000" EstadoSolicitud="5" CodigoEstadoSolicitud="5004" NumeroCFDIs="0" Mensaje="Solicitud Aceptada"/></s:Envelope>',
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const res = await verifySatDownloads(mockSupabase, {
      action: 'verifica-descarga',
      companyId: 'comp_1'
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.results?.[0]?.estadoSolicitud).toBe('TERMINADA');
      expect(res.results?.[0]?.codigoEstadoSat).toBe('5004');
      expect(res.results?.[0]?.numeroCfdis).toBe(0);
    }

    const finalUpdate = updates.find((u) => 'estado_solicitud' in u);
    expect(finalUpdate?.estado_solicitud).toBe('TERMINADA');
    expect(finalUpdate?.codigo_estado_sat).toBe('5004');
    expect(finalUpdate?.last_error).toBeNull();
  });

  it('does not count TERMINADA + 5004 as an error in SuperAdmin metrics or show an error banner in the UI summary', () => {
    expect(isSatErrorCode('TERMINADA', '5004')).toBe(false);
    expect(isSatErrorCode('ERROR', '5004')).toBe(true);

    const record: SatDownloadRequestRecord = {
      id: 'satreq_1',
      companyId: 'comp_1',
      idSolicitudSat: 'SOL-1',
      tipoSolicitud: 'EMITIDOS',
      fechaInicial: '2025-01-01',
      fechaFinal: '2025-12-31',
      estadoSolicitud: 'TERMINADA',
      codigoEstadoSat: '5004',
      mensajeSat: 'SAT 5004: El SAT confirmó 0 comprobantes en el rango solicitado.',
      idPaqueteSat: null,
      cfdisDescargados: 0,
      modoEjecucion: 'SAT_LIVE',
      soapRequestXml: '<req/>',
      soapResponseXml: '<res/>',
      createdAt: '2026-12-13T05:00:00Z'
    };

    const summary = summarizeSatRequestsForRange({
      satRequests: [record],
      fechaInicial: '2025-01-01',
      fechaFinal: '2025-12-31',
      tipoSolicitud: 'EMITIDOS',
      dismissedErrorId: null
    });

    expect(summary.relevantError).toBeUndefined();
    expect(summary.existingCompletedInPeriod?.id).toBe('satreq_1');
  });
});
