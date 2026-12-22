import { describe, expect, test } from 'bun:test';
import { selectionFor } from '../src/lib/bank-review';
import { validEvent } from '../supabase/functions/librecarga/event';

const id = '00001111-1111-4111-8111-111111111111';
const proposal = {
  line_id: 'l',
  movement_id: 'm',
  token: '1',
  bank_date: '2026-10-21',
  book_date: '2026-10-21',
  currency: 'MXN',
  bank_ref: 'abc',
  book_ref: 'abc',
  bank_label: 'En banco',
  book_label: 'En libros',
  amount: -5,
  exact: true,
};
describe('Revisión de conciliación 2027', () => {
  test('solo los cruces exactos y únicos van en lote', () => {
    expect(selectionFor([proposal, { ...proposal, line_id: '2', movement_id: 'x' }], '')).toHaveLength(2);
    expect(() => selectionFor([proposal, proposal], 'test')).toThrow();
    expect(() =>
      selectionFor([proposal, { ...proposal, line_id: '2', movement_id: 'x', exact: false }], 'test'),
    ).toThrow();
  });
  test('requiere justificación individual aunque coincida el importe', () => {
    const single = [{ ...proposal, exact: false }];
    expect(() => selectionFor(single, ' ')).toThrow();
    expect(selectionFor(single, ' orden ')[0]?.reason).toBe('orden');
  });
  test('admite el contrato anterior y verifica los campos opcionales', () => {
    const event = { id, org: id, kind: 'purchase', source: id, version: 1 };
    const data = { foreign: true, date: '2026-10-08', currency: 'USD', amount: 100, state: 'active' };
    const invoiceReview = {
      serviceEnd: '2026-10-10',
      capturedOn: '2026-12-14',
      version: '2',
      documentState: 'supported',
    };
    expect(validEvent({ ...event, data })).toBe(true);
    expect(validEvent({ ...event, data: { ...data, invoiceReview } })).toBe(true);
    expect(
      validEvent({ ...event, data: { ...data, invoiceReview: { ...invoiceReview, serviceEnd: '2026-02-30' } } }),
    ).toBe(false);
    const bankEvidence = [{ line: id, allocation: id, amount: 40, date: '2026-11-27', currency: 'USD' }];
    expect(validEvent({ ...event, data: { ...data, bankEvidence } })).toBe(false);
    expect(validEvent({ ...event, kind: 'payment', data: { ...data, bankEvidence } })).toBe(true);
  });
});
