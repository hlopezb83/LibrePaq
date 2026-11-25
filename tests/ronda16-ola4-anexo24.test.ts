import { describe, expect, test } from 'bun:test';
import { buildSatAnexo24Xml, type Anexo24CfdiMetadata } from '../src/shared/sat-anexo24';
import { fmtAnexoAmount, normalizeMetPago, resolveMontoTotalMxn } from '../src/shared/sat-anexo24-helpers';
import type { AccountWithBalance, Company, Poliza, PolizaMovement } from '../src/shared/types';

const company: Company = {
  id: 'c1',
  name: 'EMPRESA PRUEBA SA DE CV',
  rfc: 'CAN2001019K2',
  regimenFiscal: '601',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01'
};

const UUID_NAL = 'A1234567-89AB-CDEF-0123-456789ABCDEF';
const UUID_NAL2 = 'B1234567-89AB-CDEF-0123-456789ABCDEF';
const FOLIO_EXT = 'EXT-INV-77';

function mov(overrides: Partial<PolizaMovement>): PolizaMovement {
  return {
    id: 'm',
    polizaId: 'p1',
    accountId: 'a',
    accountCode: '601-01-001',
    accountName: 'Gastos',
    referencia: '',
    concepto: 'Mov',
    cargo: 0,
    abono: 0,
    cfdiUuid: null,
    ...overrides
  };
}

function poliza(movements: PolizaMovement[], extra: Partial<Poliza> = {}): Poliza {
  const base: Poliza = {
    id: 'p1',
    companyId: 'c1',
    tipo: 'EGRESO',
    folio: 1,
    fecha: '2026-10-15',
    ejercicio: 2026,
    periodo: 10,
    concepto: 'Compra',
    cfdiUuid: null,
    origin: 'MANUAL',
    totalCargos: 100,
    totalAbonos: 100,
    isBalanced: true,
    createdAt: '2026-10-15',
    movements
  };
  return Object.assign(base, extra);
}

function acc(code: string, overrides: Partial<AccountWithBalance> = {}): AccountWithBalance {
  return {
    id: `acc_${code}`,
    companyId: 'c1',
    code,
    name: `Cuenta ${code}`,
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 1,
    isAffectable: true,
    satGroupCode: '101.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 10,
    periodCharges: 5,
    periodCredits: 0,
    finalBalance: 15,
    ...overrides
  };
}

const lookup = new Map<string, Anexo24CfdiMetadata>([
  [UUID_NAL, { total: 100, rfcContraparte: 'AAA010101AAA', moneda: 'USD', tipoCambio: 17.5, formaPago: '28' }],
  [UUID_NAL2, { total: 50, rfcContraparte: 'BBB010101BBB', formaPago: '03' }],
  [FOLIO_EXT, { total: 20, rfcContraparte: 'XEXX010101000', idFiscal: 'TAX-99' }]
]);

describe('Ronda 16 Ola 4 — Anexo 24', () => {
  test('P0-4: PL conserva CompNal y CompExt juntos y en orden XSD (Nal antes que Ext)', () => {
    const p = poliza([
      mov({ id: 'm1', cargo: 100, cfdiUuid: FOLIO_EXT }),
      mov({ id: 'm2', cargo: 50, cfdiUuid: UUID_NAL2 }),
      mov({ id: 'm3', abono: 150 })
    ]);
    const res = buildSatAnexo24Xml(company, 2026, 10, 'polizas', [], [p], { cfdiLookup: lookup });
    expect(res.xml).toContain('<PLZ:CompNal');
    expect(res.xml).toContain('<PLZ:CompExt');
    const all = [...res.xml.matchAll(/<PLZ:Comp(Nal|Ext)\b/g)].map((m) => m[1]);
    expect(all).toEqual(['Ext', 'Nal']); // nodos en transacciones distintas, ninguno perdido

    const same = poliza([mov({ id: 'm1', cargo: 100, cfdiUuid: FOLIO_EXT })], {
      cfdiUuids: [UUID_NAL2]
    });
    const res2 = buildSatAnexo24Xml(company, 2026, 10, 'polizas', [], [same], { cfdiLookup: lookup });
    const order = [...res2.xml.matchAll(/<PLZ:Comp(Nal|Ext)\b/g)].map((m) => m[1]);
    expect(order).toEqual(['Nal', 'Ext']);
  });

  test('P0-5: MontoTotal en MXN (monto * TipoCambio) en PL y XF', () => {
    const p = poliza([mov({ id: 'm1', cargo: 100, cfdiUuid: UUID_NAL })]);
    const pl = buildSatAnexo24Xml(company, 2026, 10, 'polizas', [], [p], { cfdiLookup: lookup });
    expect(pl.xml).toContain('MontoTotal="1750.00"');
    expect(pl.xml).toContain('Moneda="USD" TipCamb="17.5000"');
    const xf = buildSatAnexo24Xml(company, 2026, 10, 'xf', [], [p], { cfdiLookup: lookup });
    expect(xf.xml).toContain('MontoTotal="1750.00"');
    expect(resolveMontoTotalMxn({ cfdiTotal: 10, fallback: 3, moneda: 'MXN', tipoCambio: 20 })).toBe('10.00');
    expect(resolveMontoTotalMxn({ fallback: 3, moneda: 'USD', tipoCambio: 20 })).toBe('3.00');
  });

  test('P0-6: c_MetPagos estricto 01..17,98,99; lo demás -> 99', () => {
    for (const ok of ['01', '09', '17', '98', '99']) expect(normalizeMetPago(ok)).toBe(ok);
    for (const bad of ['28', '00', '18', '31', 'XX', '', null, undefined]) {
      expect(normalizeMetPago(bad)).toBe('99');
    }
    const bankMov = mov({ id: 'b1', accountCode: '102-01-001', accountName: 'BBVA', abono: 10, paymentMethodSat: '28' });
    const pl = buildSatAnexo24Xml(company, 2026, 10, 'polizas', [], [poliza([bankMov])]);
    expect(pl.xml).toContain('MetPagoPol="99"');
    expect(pl.xml).not.toContain('MetPagoPol="28"');
    const xf = buildSatAnexo24Xml(company, 2026, 10, 'xf', [], [poliza([mov({ cargo: 100, cfdiUuid: UUID_NAL })])], {
      cfdiLookup: lookup
    });
    expect(xf.xml).toContain('MetPagoAux="99"');
  });

  test('P1-2: CT.xml excluye rubros 700/800/900 y BN.xml conserva todas las cuentas', () => {
    const tb = [
      acc('700-00-000', { isAffectable: false, satGroupCode: '700' }),
      acc('800-00-000', { isAffectable: false, satGroupCode: '800' }),
      acc('900-00-000', { isAffectable: false, satGroupCode: '900' }),
      acc('102-01-001', { level: 2, satGroupCode: '102.01' })
    ];
    const ct = buildSatAnexo24Xml(company, 2026, 10, 'catalogo', tb);
    expect(ct.xml).toContain('NumCta="102-01-001"');
    expect(ct.xml).not.toMatch(/NumCta="[789]00-00-000"/);
    expect(ct.xml).not.toMatch(/CodAgrup="[789]00"/);
    const bn = buildSatAnexo24Xml(company, 2026, 10, 'balanza', tb);
    expect(bn.xml).toContain('NumCta="102-01-001"');
  });

  test('P1-3: XF enriquecido (TaxID extranjero, RFC beneficiario, MetPagoAux, warnings)', () => {
    const p = poliza([
      mov({ id: 'm1', cargo: 100, cfdiUuid: UUID_NAL2, beneficiaryRfc: 'ZZZ010101ZZ1', paymentMethodSat: '02' }),
      mov({ id: 'm2', cargo: 20, cfdiUuid: FOLIO_EXT }),
      mov({ id: 'm3', cargo: 5, cfdiUuid: '0F1234567-89AB-CDEF-0123-456789ABCDEF'.slice(1), beneficiaryRfc: 'ZZZ010101ZZ1', paymentMethodSat: '02' })
    ]);
    const xf = buildSatAnexo24Xml(company, 2026, 10, 'xf', [], [p], { cfdiLookup: lookup });
    expect(xf.xml).toContain('<RepAux:ComprNal UUID_CFDI="' + UUID_NAL2);
    expect(xf.xml).toContain('MetPagoAux="03"');
    expect(xf.xml).toContain('RepAux:ComprExt NumFactExt="EXT-INV-77" TaxID="TAX-99"');
    expect(xf.xml.indexOf('ComprNal')).toBeLessThan(xf.xml.indexOf('ComprExt'));
    // movimiento sin CFDI en lookup usa RFC de beneficiario y MetPagoAux del movimiento
    expect(xf.xml).toContain('RFC="ZZZ010101ZZ1" MetPagoAux="02"');
  });

  test('P2-1: nunca emite -0.00', () => {
    expect(fmtAnexoAmount(-0.001)).toBe('0.00');
    expect(fmtAnexoAmount(-0)).toBe('0.00');
    expect(fmtAnexoAmount(Number.NaN)).toBe('0.00');
    expect(fmtAnexoAmount(-1.234)).toBe('-1.23');
    const tb = [acc('102-01-001', { initialBalanceComputed: -0.001, periodCharges: -0.002, finalBalance: -0.004 })];
    const bn = buildSatAnexo24Xml(company, 2026, 10, 'balanza', tb);
    expect(bn.xml).not.toContain('-0.00');
    const xc = buildSatAnexo24Xml(company, 2026, 10, 'xc', tb, [
      poliza([mov({ accountCode: '102-01-001', cargo: -0.001 })])
    ]);
    expect(xc.xml).not.toContain('-0.00');
  });
});
