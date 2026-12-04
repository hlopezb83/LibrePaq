import { describe, expect, it } from 'bun:test';
import { buildDashboardKpisFromTrialBalance } from '../engine/dashboard.engine';
import type { CfdiDocument } from '../types';

function makeRepCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi-rep-1',
    companyId: 'comp-1',
    uuid: '676875C9-7A66-4905-94E8-A1A5C0F53038',
    fecha: '2026-12-02',
    fechaPago: '2026-11-27',
    tipoComprobante: 'P',
    direction: 'EMITIDO',
    serie: 'P',
    folio: '147',
    emisorRfc: 'ESH2311092R7',
    emisorNombre: 'ELOGISTIX SHIPPING',
    receptorRfc: 'XEXX010101000',
    receptorNombre: 'INDIMEX COLOMBIA S.A.S.',
    conceptoPrincipal: 'Pago',
    claveProdServ: '84111506',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 0,
    descuento: 0,
    ivaTrasladado: 0,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 479989.44,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'CP01',
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

describe('buildDashboardKpisFromTrialBalance — periodo efectivo de CFDIs', () => {
  it('clasifica un REP (Tipo P) timbrado en diciembre con fechaPago de noviembre dentro de P11 y no en P12', () => {
    const rep = makeRepCfdi();

    const decResult = buildDashboardKpisFromTrialBalance({
      trialBalance: [],
      polizas: [],
      cfdis: [rep],
      year: 2026,
      period: 12
    });
    expect(decResult.kpis.cfdisTotalesPeriodo).toBe(0);
    expect(decResult.kpis.cfdisPendientesContabilizar).toBe(0);

    const novResult = buildDashboardKpisFromTrialBalance({
      trialBalance: [],
      polizas: [],
      cfdis: [rep],
      year: 2026,
      period: 11
    });
    expect(novResult.kpis.cfdisTotalesPeriodo).toBe(1);
    expect(novResult.kpis.cfdisPendientesContabilizar).toBe(1);
  });

  it('excluye CFDIs con tipoCambioInvalido del contador de pendientes del Dashboard', () => {
    const invalidTcCfdi = makeRepCfdi({
      id: 'cfdi-bad-tc',
      tipoComprobante: 'I',
      fecha: '2026-12-02',
      fechaPago: null,
      tipoCambioInvalido: true
    });

    const decResult = buildDashboardKpisFromTrialBalance({
      trialBalance: [],
      polizas: [],
      cfdis: [invalidTcCfdi],
      year: 2026,
      period: 12
    });
    expect(decResult.kpis.cfdisTotalesPeriodo).toBe(1);
    expect(decResult.kpis.cfdisPendientesContabilizar).toBe(0);
  });
});
