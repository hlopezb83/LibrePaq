import { expect, test } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { supabaseBackupRestore } from '../src/lib/supabase/supabase-backup-restore';
import { supabaseCompaniesAndAccounts as companies } from '../src/lib/supabase/supabase-companies-accounts';

const firm = { id: 'co', name: 'Empresa', rfc: 'AAA010101AAA', regimen_fiscal: '601',
  codigo_postal: '01000', current_period: 12, current_year: 2026 };
const row = {
  id: 'id', company_id: 'co', ejercicio: 2026, periodo: 12, fecha: '2026-12-06', created_at: '2026-12-06',
  name: 'Cuenta', code: '101', account_id: 'cta', poliza_id: 'p', tipo: 'DIARIO',
  subtotal: 100, total: 116, moneda: 'MXN', deductible_pct: 0, region_fronteriza: 'SUR',
  uuid: 'uuid', is_foreign_no_cfdi: true, validacion_efos: 'LIMPIO',
  precio_venta: 125.52, fecha_baja: '2026-12-07', baja_poliza_id: 'p',
  poliza_movements: [{ id: 'm1', account_id: 'cta', payment_method_sat: '03', business_segment_id: 'mar' }],
};

test('el respaldo conserva asignaciones, cancelaciones, datos bancarios y fecha de baja', async () => {
  const filters: string[] = [];
  await withLocalQueries(url => {
    const table = url.pathname.split('/').at(-1);
    if (table === 'companies') return Response.json([firm]);
    if (table === 'poliza_pedimentos') return Response.json([{ ...row, poliza_id: row.id }]);
    if (table === 'inventory_periods') return Response.json([
      { ...row, initial_inventory: 89, final_inventory: 35 },
      { ...row, periodo: 11, initial_inventory: 50, purchases_override: 15.88, final_inventory: 12.22 }
    ]);
    if (table === 'annual_tax_snapshots') return Response.json([{ ...row, cuca_inicial: 10.77, inpc_cierre_actual: 0 }]);
    if (table === 'tax_parameters') return Response.json([{ ...row, saldo_favor_iva_anterior: '42.17' }]);
    if (table === 'payroll_period_settings') return Response.json([{ ...row, state_code: 'JAL', isn_rate: 0 }]);
    if (table === 'accounting_rules') return Response.json([{ ...row, direction: 'ANY', is_active: false }]);
    if (table === 'bank_statement_matches') return Response.json([{ ...row, match_type: 'AUTO', matched_amount: 23.09 }]);
    if (table === 'period_locks') return Response.json([{ ...row, is_locked: true }]);
    if (table === 'polizas' || table === 'cfdi_documents') filters.push(url.searchParams.get('company_id') ?? '');
    return Response.json([row]);
  }, async () => {
    const backup = await supabaseBackupRestore.exportCompanyBackup(firm.id);
    expect(backup.company.id).toBe(firm.id);
    expect(backup.cfdis[0]?.isForeignNoCfdi).toBe(true);
    expect(backup.cfdis[0]?.deductiblePct).toBe(0);
    expect(backup.thirdParties[0]?.regionFronteriza).toBe('SUR');
    expect(backup.fixedAssets[0]?.fechaBaja).toBe('2026-12-07');
    expect(backup.fixedAssets[0]?.precioVenta).toBe(125.52);
    expect(backup.polizas[0]?.movements[0]?.paymentMethodSat).toBe('03');
    expect(backup.polizas[0]?.movements[0]?.businessSegmentId).toBe('mar');
    expect(backup.periodLocks[0]?.isLocked).toBe(true);
    expect(backup.polizaPedimentos?.[0]?.poliza_id).toBe(row.id);
    expect(backup.inventoryPeriods).toMatchObject([
      { periodo: 12, purchasesOverride: null, purchasesFromBalance: 0, costOfSales: 54 },
      { periodo: 11, purchasesOverride: 15.88, purchasesFromBalance: 0, costOfSales: 53.66 }
    ]);
    expect(backup.annualTaxSnapshots?.[0]).toMatchObject({ cucaInicial: 10.77, inpcCierreActual: 0, inpcCierreAnterior: 139.38 });
    expect(backup.taxParameters[0]?.saldoFavorIvaAnterior).toBe(42.17);
    expect(backup.payrollPeriodSettings?.[0]).toMatchObject({ stateCode: 'JAL', isnRate: 0, infonavit: 0 });
    expect(backup.polizaCfdis?.[0]).toMatchObject({ polizaId: 'p', createdAt: row.created_at });
    expect(backup.deliverableBranding?.[0]).toMatchObject({ scopeKey: 'comp_co', legalRepTitle: 'Representante Legal' });
    expect(backup.accountingRules?.[0]).toMatchObject({ direction: 'ANY', isActive: false });
    expect(backup.bankStatementMatches?.[0]).toMatchObject({ matchType: 'AUTO', matchedAmount: 23.09 });
    expect(backup.bankReconciliationClosures?.[0]?.ejercicio).toBe(2026);
    expect(backup.accountingRules?.[0]?.companyId).toBe('co');
    expect(filters).toEqual(['eq.co', 'eq.co']);
  });
});

test('al faltar la empresa la exportación se detiene antes de consultar las tablas hijas', async () => {
  const calls: string[] = [];
  await withLocalQueries(url => {
    calls.push(url.pathname);
    return Response.json([firm]);
  }, async () => {
    await expect(supabaseBackupRestore.exportCompanyBackup('otra')).rejects.toThrow('Empresa no encontrada');
  });
  expect(calls).toEqual(['/rest/v1/companies']);
});

test('los cambios de periodo respetan el año y los trece periodos y los cambios de RFC conservan la empresa', async () => {
  const saved: URL[] = [];
  await withLocalQueries((url, init) => {
    saved.push(url);
    return Response.json({ ...firm, ...JSON.parse(String(init?.body)) });
  }, async () => {
    await expect(companies.updateCompanyPeriod('co', 1999, 1)).rejects.toThrow(/ejercicio fiscal/);
    await expect(companies.updateCompanyPeriod('co', 2026, 14)).rejects.toThrow(/periodo fiscal/);
    const closed = await companies.updateCompanyPeriod('co', 2026, 13);
    expect(closed.currentPeriod).toBe(13);
    const changed = await companies.updateCompany('co', {
      name: ' Matriz ', rfc: ' bbb010101bbb ', regimenFiscal: '601', codigoPostal: '01000',
    });
    expect([changed.name, changed.rfc]).toEqual(['Matriz', 'BBB010101BBB']);
    expect(saved.map(url => url.searchParams.get('id'))).toEqual(['eq.co', 'eq.co']);
  });
});

test('el catálogo distingue movimientos bancarios y rechaza reemplazar cuentas de un periodo cerrado', async () => {
  const calls: string[] = [];
  await withLocalQueries((url, init) => {
    calls.push(url.searchParams.get('company_id') ?? '');
    if (init?.method === 'HEAD') {
      const rows = url.pathname.endsWith('/polizas') ? '0' : '1';
      return new Response(null, { headers:{ 'Content-Range':'*/' + rows } });
    }
    return Response.json([{ ejercicio:2026, periodo:12 }]);
  }, async () => {
    expect(await companies.checkCatalogReplaceEligibility('co')).toEqual({
      canReplace:false, hasPolizas:false, hasBankLines:true,
    });
    await expect(companies.replaceCompanyCatalog('co', [])).rejects.toThrow('CERRADO');
    expect(calls).toEqual(['eq.co','eq.co','eq.co']);
  });
});

test('un error en la consulta de empresas se propaga y la última empresa activa se conserva', async () => {
  const routes: string[] = [];
  await withLocalQueries(url => {
    routes.push(url.pathname);
    return Response.json([firm]);
  }, async () => {
    await expect(companies.deleteCompany(firm.id)).rejects.toThrow('al menos una empresa');
    expect(routes).toHaveLength(1);
  });
  await withLocalQueries(() => Response.json({message:'Consulta denegada', code:'42501'}, {status:403}), async () => {
    await expect(companies.getCompanies()).rejects.toThrow('42501');
  });
});

test('El respaldo pagina las reglas, admite tablas opcionales ausentes y rechaza lecturas incompletas', async () => {
  const offsets: number[] = [];
  let denied = false;
  await withLocalQueries(url => {
    const table = url.pathname.split('/').at(-1);
    if (table === 'companies') return Response.json([firm]);
    if (table === 'inventory_periods') return Response.json({ code: 'PGRST205', message: 'Ausente' }, { status: 404 });
    if (table !== 'accounting_rules') return Response.json([]);
    const offset = Number(url.searchParams.get('offset'));
    offsets.push(offset);
    if (offsets.length > 4) throw Error('Paginación sin avance');
    if (offset && denied) return Response.json({ code: '42501', message: 'Sin acceso' }, { status: 403 });
    const length = offset ? 1 : 1000;
    return Response.json(Array.from({ length }, (_, i) => ({ ...row, id: 'r' + (offset + i) })));
  }, async () => {
    const backup = await supabaseBackupRestore.exportCompanyBackup(firm.id);
    expect(backup.accountingRules).toHaveLength(1001);
    expect(backup.accountingRules?.at(-1)?.id).toBe('r1000');
    expect(backup.inventoryPeriods).toEqual([]);
    denied = true;
    await expect(supabaseBackupRestore.exportCompanyBackup(firm.id)).rejects.toThrow('[Export accounting_rules] Sin acceso');
    expect(offsets).toEqual([0, 1000, 0, 1000]);
  });
});
