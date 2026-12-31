import { expect, test, spyOn } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { getRequiredSupabase } from '../src/lib/supabase';
import { supabaseFielAndSoap as fiscal, clearFielStatusCache } from '../src/lib/supabase/supabase-fiel-soap';
import { checkRfcsAgainstCloud69B, upsert69BBatchToCloud } from '../src/lib/supabase/supabase-cxc-sat';

const companyId = 'org-fiscal';

test('el guardado local de una e.firma demo descarta sólo el certificado anterior de esa empresa', async () => {
  const id = 'sandbox_cambio';
  const other = 'sandbox_independiente';
  clearFielStatusCache();
  try {
    await withLocalQueries(url => Response.json(url.pathname.endsWith('/sat-soap-sync') ? { ok: true } : []), async () => {
      await fiscal.generateTestFiel(id);
      await fiscal.generateTestFiel(other);
      expect((await fiscal.getFielStatus(id)).hasCredentials).toBe(true);
      const status = await fiscal.saveFielCredentials({ companyId: id, passphrase: 'prueba-local' });
      expect(status).toMatchObject({ companyId: id, hasCredentials: true, certificateBase64: null });
      expect((await fiscal.getFielStatus(id)).hasCredentials).toBe(false);
      expect((await fiscal.getFielStatus(other)).hasCredentials).toBe(true);
    });
  } finally { clearFielStatusCache(); }
});

test('consulta de e.firma distingue vigencia, llave ausente y empresas independientes', async () => {
  clearFielStatusCache();
  try {
    await withLocalQueries(url => {
      if (url.pathname.endsWith('companies')) return Response.json([{ id: companyId, rfc: 'AAA010101AAA', name: 'Empresa' }]);
      return Response.json(url.searchParams.get('company_id') === 'eq.' + companyId ? [
        { company_id: companyId, valid_to: '2020-01-01', has_private_key: false, auto_sync_consecutive_errors: 2 },
      ] : []);
    }, async () => {
      const state = await fiscal.getFielStatus(companyId);
      expect([state.isExpired, state.hasPrivateKey, state.autoSyncConsecutiveErrors]).toEqual([true, false, 2]);
      expect((await fiscal.getFielStatus('otra')).hasCredentials).toBe(false);
      await expect(fiscal.generateTestFiel(companyId)).rejects.toThrow(/seguridad fiscal/);
      const demo = await fiscal.generateTestFiel('sandbox_aislado');
      expect(demo.status.companyId).toBe('sandbox_aislado');
      expect((await fiscal.getFielStatus('sandbox_aislado')).hasCredentials).toBe(true);
    });
  } finally { clearFielStatusCache(); }
});

test('un lote parcial distingue los pendientes y los errores sin sumar sus comprobantes', async () => {
  const updates: string[] = [];
  await withLocalQueries((url,init) => {
    if (url.pathname.includes('functions/v1')) return Response.json({ ok: true, results: [
      { id: 'p', estadoSolicitud: 'TERMINADA', estadoSat: '0', numeroCfdis: 80 },
      { id: 'r', estadoSolicitud: 'TERMINADA', estadoSat: '5', numeroCfdis: 9 },
      { id: 't', estadoSolicitud: 'TERMINADA', numeroCfdis: 3 },
      { id: 'l', estadoSolicitud: 'PARCIAL', numeroCfdis: 2 },
    ] });
    if (init?.method === 'PATCH') updates.push(JSON.parse(String(init.body)).estado_solicitud);
    return Response.json([]);
  }, async () => {
    const seen = await fiscal.verifyPendingSatRequests(companyId);
    expect([seen.updatedCount,seen.downloadedCount,seen.pendingCount,seen.rejectedCount]).toEqual([4,5,1,1]);
    expect(seen.message).toContain('Descarga parcial');
    expect(updates).toEqual(['EN_PROCESO','ERROR']);
  });
});

test('la consulta histórica de solicitudes queda limitada a la empresa solicitante', async () => {
  const filters: string[] = [];
  await withLocalQueries(url => {
    if (url.pathname.includes('functions/v1')) return Response.json({ ok: false });
    filters.push(url.searchParams.get('company_id') ?? '');
    return Response.json(['TERMINADA','ACEPTADA','ERROR'].map((estado_solicitud,i) =>
      ({ id:'r' + i, company_id: companyId, estado_solicitud, cfdis_descargados: 5,
        id_solicitud_sat: 's' + i, tipo_solicitud: 'RECIBIDOS', fecha_inicial: '2026-01-01', fecha_final: '2026-01-02',
        codigo_estado_sat: '5000', mensaje_sat: '', id_paquete_sat: null, modo_ejecucion: 'SANDBOX_CRYPTO',
        soap_request_xml: '', soap_response_xml: '', created_at: '2026-01-02' })));
  }, async () => {
    const seen = await fiscal.verifyPendingSatRequests(companyId);
    expect([seen.downloadedCount,seen.rejectedCount,seen.pendingCount]).toEqual([5,1,1]);
    expect(await fiscal.getSatDownloadRequests(companyId)).toHaveLength(3);
    expect(filters).toEqual(['eq.' + companyId,'eq.' + companyId]);
  });
  await withLocalQueries(() => Response.json({ error: 'Indisponible' }, { status: 503 }), async () => {
    const seen = await fiscal.verifyPendingSatRequests(companyId);
    expect(seen.ok).toBe(false);
    expect(seen.message).toContain('Indisponible');
  });
});

test('el padrón elimina RFC duplicados y separa el alcance de la empresa', async () => {
  const calls: string[] = [];
  const db = getRequiredSupabase();
  const session = spyOn(db.auth,'getSession').mockResolvedValue({ data: { session: {
    access_token: 'mock', refresh_token: 'mock', token_type: 'bearer', expires_in: 300,
    user: { id: 'test', aud:'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' },
  } }, error: null });
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true,
    value: { location: new URL('http://127.0.0.1:9/?cloud=true') } });
  try {
    await withLocalQueries((_url,init) => {
      const body = JSON.parse(String(init?.body));
      calls.push(body.action + ':' + body.companyId);
      return Response.json({ ok:true, upsertedCount:1, matches:[] });
    }, async () => {
      const item = { rfc:'AAA010101AAA', nombre:'Ejemplo', situacion:'DEFINITIVO', status:'DEFINITIVO_EFOS' } as const;
      expect((await upsert69BBatchToCloud([item,item], { companyId })).upsertedCount).toBe(1);
      const found = await checkRfcsAgainstCloud69B([item.rfc, ' aaa010101aaa ', ''], companyId);
      expect(found.checkedCount).toBe(1);
      expect(calls).toEqual(['UPSERT_69B_BATCH:org-fiscal','CHECK_69B:org-fiscal']);
    });
    const records = Array.from({ length: 1001 }, (_, i) => ({
      nombre: 'Prueba ' + i, rfc: 'ABC010101' + i, situacion: 'PRESUNTO' as const, status: 'PRESUNTO_EFOS' as const,
    }));
    const progress: number[][] = [];
    await withLocalQueries((_url, init) => {
      const batch = JSON.parse(String(init?.body));
      if (batch.records.length === 1000) return Response.json({ ok: true, upsertedCount: 999 });
      expect(batch).toEqual({ action: 'UPSERT_69B_BATCH', records: [
        { nombre: 'Prueba 1000', rfc: 'ABC0101011000', situacion: 'PRESUNTO', publicacionDof: null }
      ] });
      return Response.json({ ok: true });
    }, async () => {
      const result = await upsert69BBatchToCloud([...records, records[0]!], { onProgress: (...p) => progress.push(p) });
      expect(result.upsertedCount).toBe(1000);
      expect(progress).toEqual([[1000, 1001], [1001, 1001]]);
    });
    await withLocalQueries(() => Response.json({ error: 'Sin permiso' }, { status: 403 }), async () => {
      await expect(checkRfcsAgainstCloud69B(['AAA010101AAA'],companyId)).rejects.toThrow('Sin permiso');
    });
  } finally {
    session.mockRestore();
    if (desc) Object.defineProperty(globalThis, 'window', desc);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('el verificador distingue esperas, rechazos y desconexiones sin acreditar descargas', async () => {
  for (const [status,expected] of [['ACEPTADA','preparando'],['ERROR','rechazada']] as const) {
    await withLocalQueries(() => Response.json({ok:true,results:[{estadoSolicitud:status}]}), async () => {
      const result = await fiscal.verifyPendingSatRequests(companyId);
      expect(result.message).toContain(expected);
      expect(result.downloadedCount).toBe(0);
    });
  }
  await withLocalQueries(() => Response.json({ok:true,results:'inesperado'}), async () => {
    const result = await fiscal.verifyPendingSatRequests(companyId);
    expect(result.ok).toBe(false);
    expect(result.downloadedCount).toBe(0);
  });
  await withLocalQueries(() => Response.json([]), async () => {
    expect(await fiscal.getSatDownloadRequests('empresa-sin-historial')).toEqual([]);
  });
});

test('el ajuste de sincronización envía sólo los parámetros de su empresa y conserva el rechazo remoto', async () => {
  const request = {companyId, enabled:true, frequency:'DAILY' as const};
  await withLocalQueries((_url, init) => {
    const input = JSON.parse(String(init?.body));
    expect(input).toEqual({action:'update-auto-sync', companyId, autoSyncEnabled:true, autoSyncFrequency:'DAILY'});
    return Response.json({ ok:true, autoSyncEnabled:true, autoSyncFrequency:'DAILY', autoSyncConsecutiveErrors:0 });
  }, async () => {
    const result = await fiscal.updateFielAutoSync(request);
    expect([result.autoSyncEnabled,result.autoSyncFrequency,result.autoSyncConsecutiveErrors]).toEqual([true,'DAILY',0]);
  });
  await withLocalQueries(() => Response.json({error:'Acceso restringido'}, {status:403}), async () => {
    await expect(fiscal.updateFielAutoSync(request)).rejects.toThrow('Acceso restringido');
  });
});
