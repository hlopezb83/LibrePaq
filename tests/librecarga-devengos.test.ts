import { expect, test } from 'bun:test';
import { buildLibreCargaProposal as build, initialReviewDate } from '../src/lib/librecarga/propuesta';
import { validEvent } from '../supabase/functions/librecarga/event';
import { amount, context, day, event, id, uuid } from './librecarga-fixtures';

for (const kind of ['accrual_cost','accrual_income'] as const) {
  test(kind + ' conserva el saldo al centavo, fecha de facturación y soporte al corregir', () => {
    const c = context(), date = '2027-01-03';
    const p = event(kind, {
      originalAmount: 100, coveredAmount: 15.88, coveredOn: date, amount: 84.12, currency: 'USD', rate: 18.75,
    });
    p.previous_poliza_id = 'anterior';
    expect(initialReviewDate(p)).toBe(date);
    expect(() => build(p, c)).toThrow(date);
    c.options.date = date;
    const plan = build(p, c);
    expect(plan.poliza.periodo).toBe(1);
    expect(plan.movements.find(m => m.shipmentId)).toMatchObject({
      shipmentId: uuid, monedaOrigen: 'USD', tipoCambio: 18.75, businessSegmentId: 'local',
    });
    expect(amount(plan.movements, id(c, 'role:' + kind))).toBe(kind === 'accrual_cost' ? -1577.25 : 1577.25);
    const part = p.data.allocations![0]!;
    for (const change of [
      { coveredAmount: 15.89 }, { coveredOn: undefined }, { coveredOn: '2026-13-13' },
      { coveredAmount: -1 }, { originalAmount: undefined }, { support: uuid.toLowerCase() },
      { allocations: [] }, { allocations: [{ ...part, amount: 84.11 }] }, { rate: 1 },
      { issue: 'Vínculo pendiente' }, { opening: true }, { allocations: [{ ...part, shipmentId: '' }] },
      { allocations: [{ ...part, amount: 50 }, { ...part, amount: 34.12, mode: 'SEA' }] },
    ]) expect(() => build({ ...p, data: { ...p.data, ...change } }, c)).toThrow();
    expect(() => build(p, { ...c, locked: true })).toThrow('abierto');
    const reversal = { ...p, data: { ...p.data, state: 'cancelled' as const, cancelledOn: date, amount: 0, support: undefined } };
    expect(build(reversal, c).movements).toEqual([]);
    c.accounts.find(a => a.id === id(c, 'role:' + kind))!.type = 'GASTOS';
    expect(() => build(p, c)).toThrow('cuenta de provisión');
  });
}
test('una asignación por concepto no exige una cuenta genérica y valida su propia naturaleza', () => {
  const c = context(), p = event('accrual_income'), account = id(c,'role:revenue');
  p.data.allocations![0]!.category = 'flete';
  c.mappings = c.mappings.filter(m => m.key !== 'role:revenue');
  c.mappings.push({ company_id: c.companyId, key: 'category:accrual_income:flete', account_id: account, segment_id: null });
  expect(amount(build(p,c).movements, account)).toBe(-116);
  c.mappings.at(-1)!.account_id = id(c,'role:cost');
  expect(() => build(p,c)).toThrow('cuenta de provisión');
});

test('comisiones sin importe, origen o beneficiario confirmado no generan pólizas', () => {
  const c = context();
  for (const changes of [
    { amount: 0 }, { amount: -1 }, { amount: 11.105 }, { support: undefined }, { thirdParty: null },
    { category: 'broker' }, { category: 'otro' }, { rate: 2 }, { currency: 'USD' as const, rate: 19 },
  ]) expect(() => build(event('commission', changes), c)).toThrow();
  const broker = { ...event('commission', { category: 'broker' }), source: 'broker:' + uuid };
  expect(amount(build(broker,c).movements, id(c,'role:commission_payable'))).toBe(-116);
  const pay = event('commission_payment', { method: 'Efectivo', bankId: undefined });
  const other = uuid.slice(0,-1) + '2';
  pay.data.commissions = [{ source: uuid, amount: 100 }, { source: other, amount: 16 }];
  expect(amount(build(pay,c).movements, id(c,'cash:MXN'))).toBe(-116);
  for (const changes of [
    { commissions: [] }, { commissions: [{source: uuid,amount: 116}, {source: other,amount: 0}] },
    { commissions: [{source: uuid,amount: 115.99}] },
    { commissions: [{ source: uuid, amount: 100 }, { source: uuid.toLowerCase(), amount: 16 }] },
    { method: 'Transferencia' }, { bankId: 'bank-1' }, { support: 'bank:' + uuid },
  ]) expect(() => build({ ...pay, data: { ...pay.data, ...changes } }, c)).toThrow();
});

test('el contrato valida el formato de importes parciales, fecha y desglose de la liquidación', () => {
  const sample = { ...event('commission_payment'), id: uuid, org: uuid };
  expect(validEvent(sample)).toBe(true);
  for (const changes of [
    { originalAmount: '100' }, { coveredAmount: '0' }, { coveredOn: '2026-02-31' }, { paymentId: 'inválido' },
    { commissions: 'faltante' }, { commissions: [{ amount: 116 }] }, { commissions: [{ source: uuid, amount: '1' }] },
  ]) expect(validEvent({ ...sample, data: { ...sample.data, ...changes } })).toBe(false);
  expect(validEvent({ ...sample, data: { ...sample.data, coveredOn: day, paymentId: uuid } })).toBe(true);
});
