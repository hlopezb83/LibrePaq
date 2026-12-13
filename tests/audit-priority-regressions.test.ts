import { afterEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { guestDemoApi as demo } from '../src/lib/sandbox/guest-demo-api';
import { resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { buildDossierClosingZipBytes } from '../src/views/reportes/deliverables/deliverableDossierExport';
import { buildDeliverablesSheets } from '../src/lib/excel-export';
import { buildPlanDraftsFromCfdi } from '../src/views/polizas/filterPolizas';
import { calculateDraftIva } from '../src/views/polizas/ivaDraft';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import type { AccountWithBalance, CfdiDocument } from '../src/shared/types';
import { queryKeys } from '../src/lib/query-keys';
import { invalidatePolizaRelatedQueries } from '../src/lib/poliza-invalidation-scopes';
import { invalidateCfdiRelatedQueries } from '../src/lib/cfdi-invalidation-scopes';

async function sample(period = 12) {
  const company = (await demo.getCompanies())[0]!;
  const year = company.currentYear;
  const reportsData = await demo.getReports(company.id, year, period);
  const fiscalData = await demo.getFiscalWorkpaper(company.id, year, 12);
  return { company, year, period, reportsData, fiscalData };
}

describe('Dossier de cierre', () => {
  afterEach(() => resetGuestDemoState());

  test('01 · La ausencia de Día 17 detiene ambos archivos, el total real de cero sí es válido', async () => {
    const p = { ...await sample(), includeDia17: true, formatVerticalPct: () => '' };
    expect(() => buildDeliverablesSheets({ ...p, fiscalData: null })).toThrow('Día 17');
    expect(() => buildDossierClosingZipBytes({ ...p, fiscalData: null })).toThrow('Día 17');
    Object.assign(p.fiscalData.resumenLineaCapturaSat, {
      isrProvisionalAPagar: 0, ivaDefinitivoAPagar: 0, retencionesIsrPorEnterar: 0,
      retencionesIvaPorEnterar: 0, totalEstimadoDia17: 0
    });
    p.fiscalData.retencionesDesglose = [];
    const sheet = buildDeliverablesSheets(p).find(s => s.sheet === 'Papel Dia 17')!;
    const value = (cell: unknown) => cell && typeof cell === 'object' && 'value' in cell ? cell.value : cell;
    const total = sheet.data.find(row => String(value(row[0])).startsWith('TOTAL ESTIMADO'));
    expect(value(total?.[2])).toBe(0);
    expect(buildDossierClosingZipBytes(p).entryNames).toContain('04_Papel_Dia_17.csv');
  });

  test('02 · El XML consolidado nunca se construye a partir de un segmento', async () => {
    const p = await sample();
    const companyId = p.company.id;
    const seg = await demo.createBusinessSegment({ companyId, code: 'REG', name: 'Unidad' });
    const reportsData = await demo.getSegmentFinancialStatements(companyId, p.year, 12, seg.id);
    expect(() => buildDossierClosingZipBytes({ ...p, reportsData })).toThrow('toda la empresa');
    expect(buildDossierClosingZipBytes(p).entryNames.some(n => n.endsWith('BN.xml'))).toBe(true);
  });

  test('03 · El agrupador del catálogo base existe en el esquema y el anterior bloquea el XML', async () => {
    const p = await sample();
    const acc = p.reportsData.trialBalance.find(a => a.code === '213-01-009')!;
    const schema = await Bun.file('tests/fixtures/xsd/anexo24/CatalogosParaEsqContE.xsd').text();
    expect(schema).toContain(`<xs:enumeration value="${acc.satGroupCode}"`);
    acc.satGroupCode = '213.09';
    expect(() => buildDossierClosingZipBytes(p)).toThrow(/213\.09/);
  });

  test('03 · El periodo 13 rechaza cuentas abiertas y permite un cierre validado', async () => {
    const p = await sample(13);
    expect(() => buildDossierClosingZipBytes(p)).toThrow(/resultados abiertas/);
    await demo.closeYearPoliza(p.company.id, p.year);
    expect(buildDossierClosingZipBytes(await sample(13)).entryNames.some(n => n.endsWith('BN.xml'))).toBe(true);
  });
});

const accounts: AccountWithBalance[] = createMockCatalog().accounts.map(a => ({
  ...a, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0
}));
const doc: CfdiDocument = {
  companyId: 'comp-test', id: 'c', uuid: 'AA112233-4455-4667-8899-00AABBCCDDEE', serie: 'A', folio: '1',
  fecha: '2026-02-02', fechaPago: '2026-01-31', direction: 'EMITIDO', emisorRfc: 'SLO2204159A1',
  emisorNombre: 'EJEMPLO', receptorRfc: 'IIN040812K90', receptorNombre: 'CLIENTE', conceptoPrincipal: 'PAGO',
  claveProdServ: '84111506', subtotal: 1000, descuento: 0, ivaTrasladado: 160, isrRetenido: 0, ivaRetenido: 0,
  total: 1160, moneda: 'MXN', tipoCambio: 1, metodoPago: 'PUE', formaPago: '03', usoCfdi: 'CP01',
  statusSat: 'VIGENTE', polizaId: null, xmlRaw: '<cfdi:Comprobante/>', tipoComprobante: 'I'
};

test('04 · F4 calcula la fila activa y distingue importes iguales con otro origen', () => {
  const a = { _rowId: '1', accountId: 'gasto', referencia: 'A', concepto: '', cargo: 100, abono: 0 };
  const b = { ...a, _rowId: '2', referencia: 'B', cargo: 200 };
  const iva = { ...a, _rowId: '3', _ivaBaseRowId: '1', accountId: 'acc-iva-acreditable', cargo: 16 };
  expect(calculateDraftIva(a, [a, b], accounts).ivaCents).toBe(1600);
  expect(calculateDraftIva(b, [a, b, iva], accounts)).toMatchObject({ ivaCents: 3200, hasExistingIva: false });
  expect(calculateDraftIva(a, [a, b, iva], accounts).hasExistingIva).toBe(true);
  const equal = { ...b, cargo: 100 };
  expect(calculateDraftIva(equal, [a, equal, iva], accounts).hasExistingIva).toBe(false);
  expect(calculateDraftIva({ ...b, cargo: 0, abono: 100.05 }, [iva], accounts).ivaCents).toBe(1601);
});

test('05 · Pago y nómina usan fecha de pago, con emisión como respaldo', () => {
  const pago: CfdiDocument = { ...doc, tipoComprobante: 'P', uuidRelacionado: 'B2345678-90AB-4CDE-8123-456789ABCDEF' };
  const nomina: CfdiDocument = { ...doc, tipoComprobante: 'N', usoCfdi: 'CN01', ivaTrasladado: 0, total: 900, isrRetenido: 100 };
  for (const c of [pago, nomina]) {
    expect(buildPlanDraftsFromCfdi(c, accounts).fecha).toBe('2026-01-31');
    expect(buildPlanDraftsFromCfdi({ ...c, fechaPago: null }, accounts).fecha).toBe(doc.fecha);
  }
  expect(buildPlanDraftsFromCfdi(doc, accounts).fecha).toBe(doc.fecha);
});

test('06 · La factura PPD conserva el abono en USD y su conversión a MXN', () => {
  const catalog = accounts.map(a => a.id === 'acc-proveedores'
    ? { ...a, currency: 'USD' as const, code: '201-02-001', satGroupCode: '201.02', name: 'Proveedores USD' } : a);
  const plan = buildPlanDraftsFromCfdi({ ...doc, fechaPago: null, direction: 'RECIBIDO', moneda: 'USD',
    tipoCambio: 20, metodoPago: 'PPD', formaPago: '99', usoCfdi: 'G03' }, catalog);
  expect(plan.movements.find(m => m.accountId === 'acc-proveedores')).toMatchObject({
    abono: 23200, abonoMe: 1160, tipoCambio: 20
  });
});

async function checkCache(
  key: (company: string) => readonly unknown[],
  invalidate: (client: QueryClient, company: string) => void,
  oldValue: number, newValue: number
) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 300000 } } });
  try {
    for (const id of ['A', 'B']) client.setQueryData(key(id), oldValue);
    invalidate(client, 'A');
    const read = (id: string) => client.fetchQuery({ queryKey: key(id), queryFn: async () => newValue });
    expect(await read('A')).toBe(newValue);
    expect(await read('B')).toBe(oldValue);
  } finally { client.clear(); }
}

test('07 · Inventarios y vista previa se renuevan solo en la empresa modificada', async () => {
  await checkCache(id => queryKeys.inventoryCost(id, 2026, 12), invalidatePolizaRelatedQueries, 68000, 68500);
  await checkCache(id => queryKeys.polizaPreview(id, 'p'), invalidatePolizaRelatedQueries, 500, 800);
});

test('08 · La cartera se actualiza tras altas y bajas de CFDI para distintos cortes', async () => {
  await checkCache(id => queryKeys.cxcCxp(id, '2026-02-28'), invalidateCfdiRelatedQueries, 0, 1160);
  await checkCache(id => queryKeys.cxcCxp(id, '2026-03-31'), invalidateCfdiRelatedQueries, 1160, 0);
});
