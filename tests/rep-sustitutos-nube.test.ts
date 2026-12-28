import { test, expect } from 'bun:test';
import { getRequiredSupabase } from '../src/lib/supabase';
import { supabaseVault } from '../src/lib/supabase/supabase-vault';
import { runAutoPolizaFromCfdiWithClient } from '../src/lib/supabase/supabase-cfdi-poliza';
import { defaultVaultQuery } from '../src/shared/vault-query';
import { withLocalQueries } from './supabase-lecturas-locales';

const rep = {
  id: 'rep21', company_id: 'prueba', uuid: '11111111-1111-4111-8111-111111111111',
  fecha: '2026-08-19', fecha_pago: '2026-08-14', tipo_comprobante: 'P',
  status_sat: 'VIGENTE', estatus_cancelacion: 'En proceso', serie: 'P', folio: '21',
  xml_raw: '<test/>', poliza_id: null
};
const replacement = {
  uuid: '22222222-2222-4222-8222-222222222222', folio: 'P187',
  polizaId: 'pol-5', polizaFolio: 'INGRESO-5'
};

test('Bóveda remota conserva el SAT del original en la vista inicial y las páginas posteriores', async () => {
  const calls: unknown[] = [];
  await withLocalQueries((url, init) => {
    if (url.pathname.endsWith('/rpc/erp_cfdi_index')) return Response.json({
      ids: [rep.id], pending: [], cancelled: [], first: [rep],
      month: 1, year: 1, issued: 1, received: 0, invalid: 0,
      totals: { subtotal: 0, iva: 0, retenciones: 0, total: 0 }
    });
    if (url.pathname.endsWith('/rpc/erp_rep_sustitutos')) {
      calls.push(JSON.parse(String(init?.body)));
      return Response.json({ [rep.id]: replacement });
    }
    if (url.pathname.endsWith('/cfdi_documents')) return Response.json([rep]);
    throw Error('Petición inesperada');
  }, async () => {
    const index = await supabaseVault.getVaultIndex('prueba', defaultVaultQuery(2026, 8));
    const page = await supabaseVault.getVaultRows('prueba', [rep.id]);
    expect(page).toEqual(index.first!);
    expect(page[0]).toMatchObject({ uuid: rep.uuid, statusSat: 'VIGENTE',
      estatusCancelacion: 'En proceso', polizaId: null, repSustituto: replacement });
    expect(calls).toEqual(Array(2).fill({ p_company: 'prueba', p_ids: [rep.id] }));
  });
});

test('Una solicitud individual obsoleta se detiene antes de escribir incluso si falla el cotejo', async () => {
  for (const answer of [Response.json({ [rep.id]: replacement }), Response.json([], { status: 403 })]) {
    let writes = 0;
    await withLocalQueries(url => {
      if (url.pathname.endsWith('/rpc/erp_rep_sustitutos')) return answer;
      if (url.pathname.endsWith('/cfdi_documents')) return Response.json(rep);
      writes++;
      return Response.json([]);
    }, async () => {
      await expect(runAutoPolizaFromCfdiWithClient(getRequiredSupabase(), rep.id)).rejects.toThrow(/sustituto/);
      expect(writes).toBe(0);
    });
  }
});
