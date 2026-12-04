import { describe, expect, it } from 'bun:test';
import {
  deriveReceiptPeriod,
  FOREIGN_COUNTRIES,
  resolveBlurDecimalValue,
  validateSimulatorForm
} from '../cfdiSimulatorHelpers';

describe('deriveReceiptPeriod', () => {
  it('coincide con el periodo activo cuando la fecha pertenece al mismo mes y año', () => {
    const res = deriveReceiptPeriod('2026-10-15', 2026, 10);
    expect(res).toEqual({
      year: 2026,
      period: 10,
      label: 'P10/2026',
      isDifferentFromActive: false,
      isValidDate: true
    });
  });

  it('actualiza el periodo dinámicamente cuando el usuario cambia la fecha a otro mes o año', () => {
    const res = deriveReceiptPeriod('2025-12-28', 2026, 10);
    expect(res).toEqual({
      year: 2025,
      period: 12,
      label: 'P12/2025',
      isDifferentFromActive: true,
      isValidDate: true
    });
  });

  it('usa el periodo activo como respaldo si la fecha está vacía o es inválida', () => {
    const res = deriveReceiptPeriod('2026-02-30', 2026, 10);
    expect(res.isValidDate).toBe(false);
    expect(res.label).toBe('P10/2026');
    expect(res.isDifferentFromActive).toBe(false);
  });
});

describe('resolveBlurDecimalValue', () => {
  it('preserva el valor actual cuando draft es null (regresión focus + Tab sin editar)', () => {
    expect(resolveBlurDecimalValue(20.0, null, 4)).toBe(20.0);
    expect(resolveBlurDecimalValue(250, null, 2)).toBe(250);
  });

  it('formatea y parsea cuando el usuario sí editó el borrador', () => {
    expect(resolveBlurDecimalValue(20.0, '19.85', 4)).toBe(19.85);
    expect(resolveBlurDecimalValue(20.0, '', 4)).toBe(0);
  });
});

describe('validateSimulatorForm', () => {
  const validForeign = {
    mode: 'EXTRANJERO' as const,
    numFactExt: 'INV-2026-01',
    fecha: '2026-10-10',
    taxId: 'US-123456',
    counterpartyName: 'AWS Inc.',
    concepto: 'Hosting cloud',
    moneda: 'USD',
    tipoCambio: 20,
    subtotal: 100,
    ivaTrasladado: 0
  };

  it('acepta un comprobante extranjero válido', () => {
    expect(validateSimulatorForm(validForeign)).toEqual({});
  });

  it('rechaza campos con solo espacios y tipo de cambio 0 en moneda extranjera', () => {
    const errors = validateSimulatorForm({
      ...validForeign,
      numFactExt: '   ',
      taxId: ' ',
      counterpartyName: '',
      concepto: '  ',
      tipoCambio: 0,
      subtotal: 0
    });
    expect(errors.numFactExt).toBeDefined();
    expect(errors.taxId).toBeDefined();
    expect(errors.counterpartyName).toBeDefined();
    expect(errors.concepto).toBeDefined();
    expect(errors.tipoCambio).toBeDefined();
    expect(errors.subtotal).toBeDefined();
  });

  it('en modo GASTO_SIN_CFDI no exige taxId ni tipoCambio extranjero', () => {
    const errors = validateSimulatorForm({
      ...validForeign,
      mode: 'GASTO_SIN_CFDI',
      taxId: '',
      moneda: 'MXN',
      tipoCambio: 1
    });
    expect(errors).toEqual({});
  });
});

describe('FOREIGN_COUNTRIES', () => {
  it('excluye MEX del selector de países extranjeros', () => {
    expect(FOREIGN_COUNTRIES.some((c) => c.code === 'MEX')).toBe(false);
  });
});
