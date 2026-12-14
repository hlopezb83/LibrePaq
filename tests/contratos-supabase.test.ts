import { expect, test } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { getRequiredSupabase } from '../src/lib/supabase';
import { supabaseAdminEnterpriseApi } from '../src/lib/supabase/supabase-admin-enterprise';
import { supabaseAdminApi } from '../src/lib/supabase/supabase-admin';
import { supabaseAnnualTax } from '../src/lib/supabase/supabase-annual-tax';
import { fetchYtd113IsrCharges } from '../src/lib/supabase/supabase-fiscal-workpaper-helpers';
import { seedCompanyDefaultsInSupabase } from '../src/lib/supabase/supabase-company-seeder';
import { fetchCfdiPolizaLookup } from '../src/lib/supabase/supabase-cfdi-mappers';
import { supabaseCfdi } from '../src/lib/supabase/supabase-cfdi';
import { clearSegmentMovementsInCloud } from '../src/lib/supabase/supabase-segments-templates-helpers';
import { revertSupabaseAssetLinksForDeletedPoliza } from '../src/lib/supabase/supabase-polizas-asset-links';
import { reconcileRemovedPolizaCfdiLinks } from '../src/lib/supabase/supabase-polizas-cfdi-helpers';
import { supabasePolizasReclassify } from '../src/lib/supabase/supabase-polizas-reclassify';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';

const companyId = 'empresa';
const missingRpc = () => Response.json({ code: 'PGRST202', message: 'Function not present' }, { status: 404 });
const table = (url: URL) => url.pathname.split('/').at(-1);

test('El administrador conserva las alertas y distingue una consulta parcial de una empresa real', async () => {
  for (const totalCompanies of [0, 1]) {
    await withLocalQueries(url => {
      if (table(url) === 'platform_alerts') return Response.json([{ id: 'a', status: 'open' }]);
      if (table(url) === 'companies' && totalCompanies) return Response.json([{ id: companyId, rfc: 'AAA010101AAA' }]);
      if (['polizas', 'cfdi_documents'].includes(table(url) ?? '')) return Response.json([]);
      return missingRpc();
    }, async () => {
      expect(await supabaseAdminEnterpriseApi.getAdminPlatformAlerts()).toMatchObject([{ id: 'a', status: 'open' }]);
      expect(await supabaseAdminApi.getAdminMetrics()).toMatchObject({ totalCompanies, satErrors7d: 0 });
    });
  }
});

test('La consulta de pérdidas y el acumulado fiscal se limitan al catálogo de la empresa', async () => {
  const selected: string[] = [];
  await withLocalQueries(url => {
    if (table(url) === 'fiscal_loss_carryforwards') return Response.json([{ id: 'pf', company_id: companyId, loss_year: 2024, original_amount: 320, applied_amount: 20, remaining_amount: 300 }]);
    selected.push(url.searchParams.get('account_id') ?? '');
    return Response.json([{ cargo: 24.12, abono: 0, referencia: 'ISR', concepto: 'ISR' }]);
  }, async () => {
    expect((await supabaseAnnualTax.listFiscalLosses(companyId))[0]?.lossYear).toBe(2024);
    const account = { id: 'isr', code: '113-02-001', satGroupCode: '113.02', name: 'ISR', isAffectable: true };
    expect(await fetchYtd113IsrCharges(companyId, 2026, 12, [account])).toBe(24.12);
    expect(selected).toEqual(['in.(isr)']);
  });
});

test('Un CFDI ya registrado en el periodo conserva su folio y evita una nueva inserción', async () => {
  const uuid = '11111111-AAAA-4111-8111-111111111111';
  const xml = buildCfdi40Xml({
    uuid, fecha: '2026-10-10T10:00:00', tipoComprobante: 'I', serie: 'A', folio: '101',
    emisorRfc: 'RUL010101AA1', emisorNombre: 'Proveedor',
    receptorRfc: 'AAA010101AAA', receptorNombre: 'Empresa', conceptoPrincipal: 'Flete', claveProdServ: '80101500',
    moneda: 'MXN', tipoCambio: 1, subtotal: 100, descuento: 0, ivaTrasladado: 16,
    isrRetenido: 0, ivaRetenido: 0, total: 116, metodoPago: 'PUE', formaPago: '03', usoCfdi: 'G03',
  });
  const writes: string[] = [];
  await withLocalQueries((url, init) => {
    if (init?.method !== 'GET') writes.push(url.pathname);
    if (table(url) === 'companies') return Response.json({ id: companyId, rfc: 'AAA010101AAA' });
    if (table(url) === 'polizas') return Response.json([{ id: 'p1', tipo: 'INGRESO', folio: 9 }]);
    if (table(url) === 'cfdi_documents') return Response.json([{ uuid }]);
    return Response.json([]);
  }, async () => {
    expect((await fetchCfdiPolizaLookup([{ poliza_id: 'p1' }])).get('p1')?.folio).toBe(9);
    expect((await supabaseCfdi.batchUploadCfdiXmls(companyId, [xml])).skippedDuplicates).toBe(1);
    expect(writes).toEqual([]);
  });
});

test('La siembra de catálogo, la baja de segmento y la desvinculación conservan sus límites de empresa', async () => {
  const updates: string[] = [];
  await withLocalQueries((url, init) => {
    if (init?.method !== 'GET') {
      if (init?.method === 'PATCH') updates.push(table(url) ?? '');
      return Response.json([]);
    }
    if (table(url) === 'poliza_movements') return Response.json([{ id: 'm1' }]);
    if (table(url) === 'poliza_cfdis') return Response.json([{ poliza_id: 'p2', cfdi_uuid: 'FLETE' }]);
    if (table(url) === 'polizas') return Response.json([{ id: 'p2', cfdi_uuid: 'FLETE' }]);
    return Response.json([]);
  }, async () => {
    await seedCompanyDefaultsInSupabase(getRequiredSupabase(), {
      companyId, cleanRfc: 'AAA010101AAA', name: 'Empresa', currentPeriod: 10, currentYear: 2026, createOpeningEntry: false,
    });
    await clearSegmentMovementsInCloud('s', companyId);
    await reconcileRemovedPolizaCfdiLinks(companyId, 'p1', ['FLETE']);
  });
  expect(updates).toContain('poliza_movements');
  expect(updates).toContain('cfdi_documents');
});

test('Revertir la depreciación reconoce asientos antiguos y registros explícitos de activos', async () => {
  for (const hasEntries of [true, false]) {
    const changes: unknown[] = [];
    await withLocalQueries((url, init) => {
      if (table(url) === 'fixed_asset_depreciation_entries') return Response.json(hasEntries ? [{ asset_id: 'a1' }] : []);
      if (table(url) === 'fixed_assets' && init?.method === 'GET' && !url.searchParams.has('baja_poliza_id')) {
        return Response.json([{ id: 'a1', codigo: 'T1', meses_depreciados_previos: 5, estatus: 'ACTIVO' }]);
      }
      if (table(url) === 'fixed_assets' && init?.method === 'PATCH') changes.push(JSON.parse(String(init.body)));
      return Response.json([]);
    }, async () => {
      await revertSupabaseAssetLinksForDeletedPoliza({ companyId, polizaId: 'p1', concepto: 'Activo', origin: 'DEPRECIACION', referencias: ['DEP-T1'] });
      expect(changes).toMatchObject([{ meses_depreciados_previos: 4 }]);
    });
  }
});

test('Una línea bancaria relacionada con un periodo cerrado bloquea la reclasificación', async () => {
  const writes: string[] = [];
  await withLocalQueries((url, init) => {
    if (url.pathname.includes('/rpc/')) return missingRpc();
    if (init?.method !== 'GET') writes.push(url.pathname);
    if (table(url) === 'accounts') return Response.json(['a1', 'a2'].map(id => ({ id, name: id, code: id, is_affectable: true })));
    if (table(url) === 'poliza_movements') return Response.json([{ id: 'm', poliza_id: 'p1', polizas: { ejercicio: 2026, periodo: 10 } }]);
    if (table(url) === 'bank_statement_matches') return Response.json([{ bank_line_id: 'l' }]);
    if (table(url) === 'bank_statement_lines' && url.searchParams.has('id')) return Response.json([{ ejercicio: 2026, periodo: 9 }]);
    if (table(url) === 'period_locks' && url.searchParams.has('periodo')) return Response.json({ is_locked: true });
    return Response.json([]);
  }, async () => {
    await expect(supabasePolizasReclassify.reclassifyAccountMovements({
      companyId, ejercicio: 2026, fromAccountId: 'a1', toAccountId: 'a2',
    })).rejects.toThrow(/cerrado/i);
    expect(writes).toEqual([]);
  });
});

test('Un ejercicio fiscal repetido o una alerta irreconocible se rechazan antes de calcular totales', async () => {
  const loss = { id: 'pf', company_id: companyId, loss_year: 2024, original_amount: 1, applied_amount: 0, remaining_amount: 1 };
  await withLocalQueries(url => Response.json(table(url) === 'platform_alerts' ? [{ id: 'a', status: 'sin estado' }] : [loss, loss]), async () => {
    await expect(supabaseAnnualTax.listFiscalLosses(companyId)).rejects.toThrow(/duplicado/);
    await expect(supabaseAdminEnterpriseApi.getAdminPlatformAlerts()).rejects.toThrow();
  });
});
