import { expect, spyOn, test } from 'bun:test';
import { cfdiList, resolveCfdiEffectivePeriod } from '../src/lib/supabase/supabase-cfdi-list';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-document';
import { enrichBackupSupabaseCfdi } from '../src/lib/supabase/supabase-backup-enrichment';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import { cfdiCalendarDay } from '../src/shared/date-utils';
import { buildBankLinePolizaPlan } from '../src/shared/engine/bank-poliza-plan.engine';
import { accumulateCompanyCfdisForMonitor } from '../src/shared/engine/despacho-monitor-cfdi.helper';
import { resolveDiotDocAmounts } from '../src/shared/engine/diot-amounts';
import { pendingForJournal } from '../src/shared/workspace-count';
import { suggestBankCounter } from '../src/views/fiscal-bancos/BankLinePolizaModal';

const sale = {
  company_id: 'local', id: 'factura', fecha: '2026-11-01T02:00:00+00:00', tipo_comprobante: 'I',
  metodo_pago: 'PPD', direction: 'EMITIDO', subtotal: 1000, iva_trasladado: 160, total: 1160,
  moneda: 'MXN', status_sat: 'VIGENTE'
};

test('L01 · DyP distingue las subcuentas aunque el catálogo empiece por IVA', () => {
  const iva = { code: '213-01-001', name: 'IVA por pagar' };
  const isr = { code: '213-01-002', name: 'ISR por pagar' };
  for (const group of [[iva, isr], [isr, iva]]) {
    expect(suggestBankCounter(group, [isr.code, '213'], ['isr'])).toBe(isr.code);
    expect(suggestBankCounter(group, [iva.code, '213'], ['iva'])).toBe(iva.code);
  }
  expect(suggestBankCounter([iva], [isr.code, '213'], ['isr'])).toBe('');
});

test('L02 · las sugerencias PPD no rellenan roles faltantes o ambiguos', () => {
  const bank = { code: '102.02', name: 'Banco adicional' };
  const vat = { code: '119.02', name: 'IVA pendiente' };
  const hints = ['119-01-001', '119'];
  const retained = { code: '119-01-002', name: 'IVA Retenido Pendiente de Entero' };
  expect(suggestBankCounter([bank, retained], hints, ['pendiente'])).toBe('');
  expect(suggestBankCounter([bank], hints, ['pendiente'])).toBe('');
  expect(suggestBankCounter([bank, vat], hints, ['pendiente'])).toBe(vat.code);
  expect(suggestBankCounter([vat, { ...vat, code: '119.03' }], hints, ['pendiente'])).toBe('');
});

test('L03 · el REP en otro bloque sólo reconoce el ingreso en flujo y liquida IVA en ambos regímenes', () => {
  const payment = {
    ...sale, id: 'rep', fecha_pago: '2026-10-31', tipo_comprobante: 'P', subtotal: 0, total: 0, iva_trasladado: 0,
    related_docs: [{ idDocumento: 'factura', impPagado: 1160, monedaDr: 'MXN', pagoMoneda: 'MXN',
      traslados: [{ impuesto: '002', base: 1000, importe: 160 }] }]
  };
  for (const cash of [true, false]) {
    const before = accumulateCompanyCfdisForMonitor([sale], 'local', 2026, 10, cash);
    expect(before.ingresosPeriodoCents).toBe(cash ? 0 : 100000);
    expect(before.ivaTrasCents).toBe(0);
    const after = accumulateCompanyCfdisForMonitor([payment], 'local', 2026, 10, cash, before);
    expect(after).toMatchObject({ ingresosPeriodoCents: 100000, ingresosAcumCents: 100000,
      ivaTrasCents: 16000, pendingCfdisCount: 1 });
  }
});

test('L04 y L07 · un tipo de cambio inválido no acredita IVA ni agrega un pendiente', () => {
  const invalid = { ...sale, direction: 'RECIBIDO', metodo_pago: 'PUE', moneda: 'USD', tipo_cambio_invalido: true };
  const result = accumulateCompanyCfdisForMonitor([invalid, sale], 'local', 2026, 10, false);
  expect(result).toMatchObject({ ivaAcredCents: 0, deduccionesAcumCents: 0, pendingCfdisCount: 1, monthCfdisCount: 2 });
  const doc = mapSupabaseCfdi(sale);
  expect(pendingForJournal(doc)).toBe(true);
  for (const changes of [{ tipoCambioInvalido: true }, { polizaId: 'asiento' }, { libreCargaReversed: true },
    { total: 0, descuento: 1000 }, { statusSat: 'CANCELADO' as const }]) {
    expect(pendingForJournal({ ...doc, ...changes })).toBe(false);
  }
});

test('L05 · sin desglose bastan el banco y la contracuenta en ambos sentidos', () => {
  const accounts = createMockCatalog().accounts.filter(a => ['acc-bancos', 'acc-clientes'].includes(a.id));
  for (const cargoBanco of [200, 0]) {
    const input = { accounts, accountId: 'acc-bancos', counterAccountCode: accounts[1]!.code,
      cargoBanco, abonoBanco: 200 - cargoBanco, referencia: 'ABC', descripcion: 'Pago' };
    const plan = buildBankLinePolizaPlan({ ...input, desglosarIva: false });
    expect(plan.movements).toHaveLength(2);
    expect(plan.movements.find(m => m.isBankMovement)?.abono).toBe(cargoBanco);
    expect(() => buildBankLinePolizaPlan({ ...input, desglosarIva: true })).toThrow();
  }
});

test('D03 y D04 · día de México para el periodo, instante completo para el respaldo', () => {
  const raw = { ...sale, exportacion: '02', art5_iva_classification: 'MIXTO', tipo_cambio_invalido: true };
  const doc = mapSupabaseCfdi(raw);
  expect(doc.fecha).toBe('2026-10-31');
  expect(resolveCfdiEffectivePeriod({ fecha: raw.fecha, tipoComprobante: 'I' })).toEqual({ ejercicio: 2026, periodo: 10 });
  expect(enrichBackupSupabaseCfdi(doc, raw)).toMatchObject({
    fecha: raw.fecha, tipoCambioInvalido: true, exportacion: '02', art5IvaClassification: 'MIXTO'
  });
  expect(cfdiCalendarDay('2026-12-31T23:30:00')).toBe('2026-12-31');
  expect(cfdiCalendarDay('2027-01-01T03:00:00+00:00')).toBe('2026-12-31');
  expect(resolveCfdiEffectivePeriod({ fecha: '2027-01-09', fechaPago: '2026-12-30', tipoComprobante: 'P' }))
    .toEqual({ ejercicio: 2026, periodo: 12 });
  for (const rawDate of ['2026-11-01', '2026-11-01T00:00:00Z', '2026-11-01T06:00:00Z']) {
    expect(cfdiCalendarDay(rawDate)).toBe('2026-11-01');
  }
});

test('D05 · la proyección ligera solicita el artículo 5 y conserva el tratamiento DIOT', async () => {
  const raw = { ...sale, direction: 'RECIBIDO', metodo_pago: 'PUE', art5_iva_classification: 'EXENTO', xml_raw: '<xml/>' };
  const spy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const fields = url.searchParams.get('select')?.split(',').map(x => x.trim());
    const row = fields?.includes('*') ? raw : Object.fromEntries(Object.entries(raw).filter(([k]) => fields?.includes(k)));
    return Response.json([row]);
  }, { preconnect: fetch.preconnect }));
  try {
    const [light] = await cfdiList.getCfdis('local', { includeXml: false });
    const [full] = await cfdiList.getCfdis('local', { includeXml: true });
    expect(light?.xmlRaw).toBe('');
    expect(light?.art5IvaClassification).toBe('EXENTO');
    expect(resolveDiotDocAmounts(light!)).toEqual(resolveDiotDocAmounts(full!));
    expect(resolveDiotDocAmounts(light!).ivaNoAcreditable16Exento).toBe(160);
  } finally {
    spy.mockRestore();
  }
});
