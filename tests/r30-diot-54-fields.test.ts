import { describe, expect, it } from 'bun:test';
import { buildDiot54BatchLine, computeDiotReportData } from '../src/shared/engine/diot.engine';
import type { CfdiDocument, Company } from '../src/shared/types';

const company: Company = {
  id: 'comp-diot-r30',
  name: 'Comercializadora R30 SA de CV',
  rfc: 'COM200101AB1',
  regimenFiscal: '601 - General',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2025,
  currentPeriod: 12,
  createdAt: '2025-01-01T00:00:00Z'
};

describe('Ronda 30 Ola 2 — DIOT Layout 54 campos y Periodo 13', () => {
  it('genera exactamente 54 campos delimitados por pipe (53 pipes) en el layout DIOT 2025/2026', () => {
    const line = buildDiot54BatchLine({
      rfc: 'PROV800101AA1',
      nombre: 'Proveedor Nacional',
      tipoTercero: '04',
      tipoOperacion: '85',
      actosPagados16: 10_000,
      ivaAcreditable16: 1_600,
      ivaRetenido: 0,
      manifestacionEfectos: '01'
    });
    const fields = line.split('|');
    expect(fields).toHaveLength(54);
    expect(fields[0]).toBe('04');
    expect(fields[1]).toBe('85');
    expect(fields[2]).toBe('PROV800101AA1');
    expect(fields[53]).toBe('01');
  });

  it('AUD-ME-07: normaliza periodo 13 -> 12 al contar unpostedPaidCfdisCount', () => {
    const cfdiDicSinPoliza: CfdiDocument = {
      id: 'c-dic-unposted',
      companyId: company.id,
      uuid: 'DDDD1111-1111-4111-8111-111111111111',
      serie: 'A',
      folio: '10',
      claveProdServ: '81112100',
      tipoComprobante: 'I',
      direction: 'RECIBIDO',
      emisorRfc: 'PROV800101AA1',
      emisorNombre: 'Proveedor Dic',
      receptorRfc: company.rfc,
      receptorNombre: company.name,
      fecha: '2025-12-18T12:00:00',
      subtotal: 5_000,
      descuento: 0,
      ivaTrasladado: 800,
      ivaRetenido: 0,
      isrRetenido: 0,
      total: 5_800,
      moneda: 'MXN',
      tipoCambio: 1,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'G03',
      conceptoPrincipal: 'Gastos diciembre',
      statusSat: 'VIGENTE',
      xmlRaw: '',
      polizaId: null,
      createdAt: '2025-12-18T12:00:00Z'
    };

    const reportP13 = computeDiotReportData({
      company,
      ejercicio: 2025,
      periodo: 13,
      cfdis: [cfdiDicSinPoliza],
      polizaIdsInPeriod: new Set<string>(),
      trialBalance: []
    });

    expect(reportP13.unpostedPaidCfdisCount).toBe(1);
    expect(reportP13.filename).toContain('_13.txt');
  });
});
