import { expect, test } from 'bun:test';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-document';
import { accumulateCashFlows } from '../src/shared/engine/cash-basis-activity';
import { indexPaidDocuments } from '../src/shared/engine/diot-period';
import { computeSatAddPillar } from '../src/shared/engine/three-way-tieout.helpers';
import type { Company } from '../src/shared/types';

const company = { id: 'demo', regimenFiscal: '601', rfc: 'AAA010101AAA' } as Company;
function calculate(percentage: number | null) {
  const doc = mapSupabaseCfdi({
    id: 'invoice', company_id: company.id, uuid: 'EXT-TEST', fecha: '2027-01-20',
    tipo_comprobante: 'I', direction: 'RECIBIDO', moneda: 'MXN', subtotal: 100, total: 100,
    poliza_id: 'approved', metodo_pago: 'PUE', is_foreign_no_cfdi: true, deductible_pct: percentage,
  });
  const params = {
    company, ejercicio: 2027, periodo: 1, cfdis: [doc], trialBalance: [], polizaIdsInPeriod: new Set(['approved']),
  };
  const { dedPerCents } = accumulateCashFlows(params, false, 1);
  const { paidRecibidos } = indexPaidDocuments(params);
  return { doc, dedPerCents, paidRecibidos, sat: computeSatAddPillar([doc], 2027, 1, company) };
}

test('una invoice sin dictamen conserva el vínculo contable sin inferir una deducción', () => {
  const { doc, dedPerCents, paidRecibidos, sat } = calculate(null);
  expect(doc.total).toBe(100);
  expect(doc.polizaId).toBe('approved');
  expect(doc.deductiblePct).toBeUndefined();
  expect(dedPerCents).toBe(0);
  expect(paidRecibidos).toHaveLength(0);
  expect(sat.gasCents).toBe(0);
});

test('un dictamen parcial conserva centésimas y distingue un cero explícito', () => {
  expect(calculate(42.5).dedPerCents).toBe(4250);
  expect(calculate(42.5).paidRecibidos).toHaveLength(1);
  expect(calculate(0).doc.deductiblePct).toBe(0);
  expect(calculate(100).dedPerCents).toBe(10000);
});
