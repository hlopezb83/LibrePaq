import { describe, expect, test } from 'bun:test';
import { companyFielStatus } from '../src/views/admin/adminCompaniesHelpers';

describe('Directorio de empresas · e.firma', () => {
  const now = Date.parse('2026-12-13T12:00:00-06:00');

  test('una fecha aislada no acredita el registro de una e.firma', () => {
    expect(companyFielStatus({ hasFiel: false, fielValidTo: '2025-04-02' }, now).label).toBe('Sin registrar');
  });

  test('el certificado registrado que ya venció se identifica como vencido', () => {
    expect(companyFielStatus({ hasFiel: true, fielValidTo: '2026-12-13T17:59:59Z' }, now))
      .toEqual({ label: 'Vencida', tone: 'red' });
  });

  test('registrada no afirma vigencia ante una fecha desconocida', () => {
    for (const fielValidTo of [null, undefined, '', 'sin dato', '2026-12-13T18:01:00Z']) {
      expect(companyFielStatus({ hasFiel: true, fielValidTo }, now).label).toBe('Registrada');
    }
  });
});
