import { expect, test } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { getRequiredSupabase } from '../src/lib/supabase';
import { supabaseAnnualTax } from '../src/lib/supabase/supabase-annual-tax';
import { runBatchAutoPolizaWithClient } from '../src/lib/supabase/supabase-cfdi-poliza-batch';
import { fetchMonthlyTrendPolizas } from '../src/lib/supabase/supabase-dashboard-trend';
import { fetchCompanyMovementSummary } from '../src/lib/supabase/supabase-reports-dashboard';

const companyId = 'empresa';
const page = Array.from({ length: 1000 }, (_, i) => ({
  account_id: 'a' + i, periodo: 12, ejercicio: 2026, cargo: '10.12', abono: '0',
}));

test('el resumen lee la página siguiente y mantiene número de cuenta y centavos', async () => {
  const offsets: string[] = [];
  await withLocalQueries(url => {
    const offset = url.searchParams.get('offset') ?? '';
    offsets.push(offset);
    return Response.json(offset === '1000' || offsets.length > 1 ? [{ ...page[0], account_id: 'última' }] : page);
  }, async () => {
    const rows = await fetchCompanyMovementSummary(companyId, 2026);
    expect(rows).toHaveLength(1001);
    expect(rows.at(-1)?.account_id).toBe('última');
    expect(rows.at(-1)?.cargo).toBe(10.12);
  });
  expect(offsets).toEqual(['0', '1000']);
});

test('una segunda página denegada no entrega saldos parciales', async () => {
  let calls = 0;
  await withLocalQueries(() => {
    calls++;
    return calls === 1 ? Response.json(page) : Response.json({ code: '42501', message: 'Sin acceso' }, { status: 403 });
  }, async () => {
    await expect(fetchCompanyMovementSummary(companyId, 2026)).rejects.toThrow('Sin acceso');
  });
  expect(calls).toBe(2);
});

test('sólo una función ausente permite la consulta alternativa y conserva la empresa', async () => {
  const filters: URL[] = [];
  await withLocalQueries(url => {
    if (url.pathname.includes('/rpc/')) return Response.json({ code: 'PGRST202' }, { status: 404 });
    filters.push(url);
    return Response.json([]);
  }, async () => { expect(await fetchCompanyMovementSummary(companyId, 2026)).toEqual([]); });
  expect(filters).toHaveLength(1);
  expect(filters[0]?.searchParams.get('polizas.company_id')).toBe('eq.empresa');
  expect(filters[0]?.searchParams.get('polizas.ejercicio')).toBe('lte.2026');
});

test('la anual sólo recupera XML de nómina y limita las partidas al ejercicio de la empresa', async () => {
  const urls: URL[] = [];
  await withLocalQueries(url => {
    urls.push(url);
    const table = url.pathname.split('/').at(-1);
    if (table === 'companies') return Response.json([{ id: companyId, name: 'Empresa', rfc: 'AAA010101AAA',
      regimen_fiscal: '601', current_year: 2026, current_period: 12 }]);
    if (table === 'cfdi_documents') {
      if (url.searchParams.get('id')) return Response.json([{ id: 'n1', xml_raw: '<Nomina/>' }]);
      return Response.json(['N','I'].map((tipo_comprobante, i) => ({
        id: i ? 'f1' : 'n1', uuid: 'uuid-' + i, company_id: companyId, fecha: '2026-12-10', tipo_comprobante,
        direction: 'RECIBIDO', moneda: 'MXN', total: 100, subtotal: 100, status_sat: 'VIGENTE', metodo_pago: 'PUE',
      })));
    }
    if (table === 'custom_inpc_entries') return Response.json([{ year: 2026, month: 12, inpc_value: 151 }]);
    return Response.json([]);
  }, async () => {
    const annual = await supabaseAnnualTax.getAnnualTaxSummary(companyId, 2026);
    expect(annual.ejercicio).toBe(2026);
  });
  const xml = urls.filter(url => url.pathname.endsWith('cfdi_documents') && url.searchParams.has('id'));
  expect(xml.map(url => url.searchParams.get('id'))).toEqual(['in.(n1)']);
  const ledger = urls.filter(u => u.pathname.endsWith('poliza_movements'));
  expect(ledger.some(u => u.searchParams.get('polizas.ejercicio') === 'lte.2026' &&
    u.searchParams.get('polizas.company_id') === 'eq.empresa')).toBe(true);
});

test('el lote deduplica identificadores y busca la factura relacionada dentro de cada empresa', async () => {
  const lookup: string[] = [];
  const docs = ['a','b'].map(id => ({ id, uuid: 'p-' + id, uuid_relacionado: 'FACTURA', company_id: id,
    tipo_comprobante: 'P', status_sat: 'VIGENTE', direction: 'RECIBIDO', fecha: '2026-12-01',
    emisor_rfc: 'BBB010101BBB', moneda: 'MXN', subtotal: 10, total: 10 }));
  const repChecks: unknown[] = [];
  await withLocalQueries((url, init) => {
    if (url.pathname.endsWith('/rpc/erp_rep_sustitutos')) {
      repChecks.push(JSON.parse(String(init?.body)));
      return Response.json({});
    }
    if (url.pathname.endsWith('cfdi_documents')) {
      if (url.searchParams.has('uuid')) {
        lookup.push(url.searchParams.get('company_id') ?? '');
        return Response.json([{ uuid: 'FACTURA', moneda: 'MXN', total: 100, status_sat: 'VIGENTE' }]);
      }
      return Response.json(docs);
    }
    if (url.pathname.endsWith('sat_efos_69b')) return Response.json([{ rfc: 'BBB010101BBB', situacion: 'DEFINITIVO' }]);
    return Response.json([]);
  }, async () => {
    const result = await runBatchAutoPolizaWithClient(getRequiredSupabase(), ['a','b','a']);
    expect(result.count).toBe(0);
    expect(result.failedCount).toBe(2);
  });
  expect(lookup.sort()).toEqual(['eq.a', 'eq.b']);
  expect(repChecks).toEqual([{p_company:'a',p_ids:['a']},{p_company:'b',p_ids:['b']}]);
});

test('la tendencia alternativa excluye P13 y conserva las dos partidas del mes', async () => {
  const calls: URL[] = [];
  await withLocalQueries(url => {
    if (url.pathname.includes('/rpc/')) return Response.json({ code: 'PGRST202' }, { status: 404 });
    calls.push(url);
    const account = { type: 'INGRESOS', code: '401', sat_group_code: '401.01' };
    return Response.json([
      { polizas: [{ periodo: 12 }], accounts: account, cargo: 10.01, abono: 0 },
      { polizas: { periodo: 12 }, accounts: [account], cargo: 0, abono: 537.22 },
    ]);
  }, async () => {
    const result = await fetchMonthlyTrendPolizas(companyId, 2026);
    expect(result).toHaveLength(1);
    expect(result[0]?.periodo).toBe(12);
    expect(result[0]?.poliza_movements?.map(m => [m.cargo, m.abono])).toEqual([[10.01, 0], [0, 537.22]]);
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.searchParams.getAll('polizas.periodo')).toEqual(['gte.1','lte.12']);
  expect(calls[0]?.searchParams.get('polizas.company_id')).toBe('eq.' + companyId);
});

test('el rechazo del resumen mensual se propaga sin una segunda consulta', async () => {
  let attempts = 0;
  await withLocalQueries(() => {
    attempts++;
    return Response.json({ code: '42501', message: 'Sin acceso' }, { status: 403 });
  }, async () => {
    await expect(fetchMonthlyTrendPolizas(companyId, 2026)).rejects.toThrow('Sin acceso');
  });
  expect(attempts).toBe(1);
});
