import { expect, test } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { supabaseFielAndSoap } from '../src/lib/supabase/supabase-fiel-soap';

test('la verificación de un rango vacío SAT 5004 termina sin marcar un rechazo', async () => {
  const updates: unknown[] = [];
  await withLocalQueries((url, init) => {
    if (url.pathname.includes('functions/v1')) {
      return Response.json({ ok: true, results: [
        { id: 'sin-cfdi', estadoSolicitud: 'ERROR', estadoSat: '5', codigoEstadoSat: '5004', numeroCfdis: 0 },
      ] });
    }
    if (init?.method === 'PATCH') {
      updates.push([url.searchParams.get('id'), JSON.parse(String(init.body))]);
    }
    return Response.json([]);
  }, async () => {
    const result = await supabaseFielAndSoap.verifyPendingSatRequests('org-fiscal');
    expect(result).toMatchObject({ ok: true, updatedCount: 1, downloadedCount: 0, rejectedCount: 0, pendingCount: 0 });
    expect(result.message).toContain('0 comprobantes');
    expect(updates).toEqual([['eq.sin-cfdi', {
      estado_solicitud: 'TERMINADA', codigo_estado_sat: '5004',
      mensaje_sat: expect.stringContaining('0 comprobantes'), last_error: null,
    }]]);
  });
});
