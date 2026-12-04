import { describe, expect, test } from 'bun:test';
import {
  computeSueldos605AnnualSummary,
  isCompanyRegimen605,
  parseNominaXmlTotals
} from '../engine/sueldos-605.engine';
import type { CfdiDocument } from '../types';

function makeCfdi(overrides: Partial<CfdiDocument>): CfdiDocument {
  return {
    id: `cfdi-${Math.random().toString(36).slice(2, 8)}`,
    companyId: 'comp-605',
    uuid: '11111111-1111-4111-8111-111111111111',
    serie: 'A',
    folio: '1',
    fecha: '2026-06-15',
    direction: 'RECIBIDO',
    tipoComprobante: 'I',
    emisorRfc: 'EMP010101AAA',
    emisorNombre: 'PATRON EJEMPLO SA DE CV',
    receptorRfc: 'LOBH831029IX9',
    receptorNombre: 'HECTOR LOPEZ',
    conceptoPrincipal: 'Concepto',
    claveProdServ: '84111500',
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 0,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1000,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'S01',
    moneda: 'MXN',
    tipoCambio: 1,
    statusSat: 'VIGENTE',
    polizaId: null,
    deductiblePct: 100,
    xmlRaw: '',
    ...overrides
  };
}

describe('Modo Persona Física — Sueldos y Salarios (Régimen 605)', () => {
  test('isCompanyRegimen605 solo activa para Persona Física (13 chars) con régimen 605', () => {
    expect(isCompanyRegimen605({ rfc: 'LOBH831029IX9', regimenFiscal: '605 - Sueldos y Salarios' })).toBe(true);
    expect(isCompanyRegimen605({ rfc: 'LOBH831029IX9', regimenFiscal: '612 - Actividad Empresarial' })).toBe(false);
    expect(isCompanyRegimen605({ rfc: 'EMP010101AAA', regimenFiscal: '605 - Sueldos y Salarios' })).toBe(false);
  });

  test('parseNominaXmlTotals extrae TotalGravado, TotalExento e ISR retenido (002) de Nómina 1.2', () => {
    const xml = `<cfdi:Comprobante><cfdi:Complemento><nomina12:Nomina><nomina12:Percepciones TotalGravado="50000.00" TotalExento="5000.00"/><nomina12:Deducciones><nomina12:Deduccion TipoDeduccion="002" Importe="12500.00"/></nomina12:Deducciones></nomina12:Nomina></cfdi:Complemento></cfdi:Comprobante>`;
    const parsed = parseNominaXmlTotals(xml, 55000, 0);
    expect(parsed.gravado).toBe(50000);
    expect(parsed.exento).toBe(5000);
    expect(parsed.totalPercepciones).toBe(55000);
    expect(parsed.isrRetenido).toBe(12500);
  });

  test('agrupa múltiples patrones, rechaza D01 en efectivo (01), resta NC D07 y calcula Art. 152', () => {
    const cfdis: CfdiDocument[] = [
      makeCfdi({
        tipoComprobante: 'N',
        emisorRfc: 'PAT100101AAA',
        emisorNombre: 'PATRON UNO SA',
        usoCfdi: 'CN01',
        subtotal: 300000,
        isrRetenido: 75000,
        total: 225000
      }),
      makeCfdi({
        tipoComprobante: 'N',
        emisorRfc: 'PAT200202BBB',
        emisorNombre: 'PATRON DOS SA',
        usoCfdi: 'CN01',
        subtotal: 200000,
        isrRetenido: 45000,
        total: 155000
      }),
      // D01 en efectivo -> rechazada
      makeCfdi({
        tipoComprobante: 'I',
        usoCfdi: 'D01',
        formaPago: '01',
        total: 4000
      }),
      // D07 pagada con tarjeta -> deducible
      makeCfdi({
        tipoComprobante: 'I',
        usoCfdi: 'D07',
        formaPago: '04',
        total: 25000
      }),
      // Nota de crédito D07 -> resta $5,000
      makeCfdi({
        tipoComprobante: 'E',
        usoCfdi: 'D07',
        formaPago: '04',
        total: 5000
      }),
      // D10 colegiatura -> exenta de tope global, topada por nivel PRIMARIA ($12,900)
      makeCfdi({
        tipoComprobante: 'I',
        usoCfdi: 'D10',
        formaPago: '03',
        total: 18000
      })
    ];

    const summary = computeSueldos605AnnualSummary({
      cfdis,
      ejercicio: 2026,
      manualInputs: {
        interesesHipotecariosD05: 10000,
        interesesBancarios614: 5000,
        isrRetenidoBancos614: 1000,
        nivelColegiaturaD10: 'PRIMARIA'
      }
    });

    expect(summary.employers.length).toBe(2);
    expect(summary.obligadoDeclaracionAnual).toBe(true);
    expect(summary.totalGravado).toBe(500000);
    expect(summary.totalIsrRetenido).toBe(121000);
    expect(summary.totalDeduccionesRechazadasEfectivo).toBe(4000);
    // D07 neto = 20,000; D05 = 10,000; D10 topada a 12,900 => total = 42,900
    expect(summary.totalDeduccionesAplicadas).toBe(42900);
    expect(summary.ingresosAcumulables).toBe(505000);
    expect(summary.baseGravable).toBe(462100);
    expect(summary.alerts.length).toBe(1);
    expect(summary.resultadoTipo).toBe('SALDO_A_FAVOR');
    expect(summary.saldoFinal).toBeGreaterThan(0);
  });
});
