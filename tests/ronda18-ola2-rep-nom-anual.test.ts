import { describe, expect, test } from 'bun:test';
import { computeRepDocBreakdown } from '../src/shared/engine/auto-poliza-related';
import { parseXmlRetencionDrByDocUuid } from '../src/shared/engine/auto-poliza-rep-retention-xml';
import { buildPayrollNominaMovements } from '../src/shared/engine/auto-poliza-nomina';
import { AccountingInvariantError } from '../src/shared/engine/invariants-and-math';
import { parseNominaCfdiMetrics } from '../src/shared/engine/payroll-summary-helpers';
import { computePayrollPeriodSummary } from '../src/shared/engine/payroll-summary.engine';
import { parseCfdiPreview } from '../src/shared/cfdi-preview-parser';
import { computeAnnualInflation } from '../src/shared/engine/annual-tax-inflation.helper';
import { computeAnnualFixedAssetFiscalDeduction } from '../src/shared/engine/annual-tax-assets.helper';
import { calculateArt152AnnualPfIsr, computeAnnualTaxSummary } from '../src/shared/engine/annual-tax.engine';
import { computeIsrProvisionApplication } from '../src/shared/engine/tax-provision-isr.helper';
import type { Account, AccountWithBalance, CfdiDocument, Company, FiscalWorkpaperResponse } from '../src/shared/types';
import type { FixedAssetRecord } from '../src/shared/types/fiscal.types';

const mkAcc = (code: string, name: string, type: Account['type'], satGroupCode: string, finalBalance = 0, periodCharges = 0, periodCredits = 0): AccountWithBalance => ({
  id: `acc-${code}`,
  companyId: 'c1',
  code,
  name,
  type,
  nature: type === 'ACTIVO' || type === 'COSTOS' || type === 'GASTOS' ? 'DEUDORA' : 'ACREEDORA',
  level: 3,
  parentCode: `${code.slice(0, 3)}-00-000`,
  isAffectable: true,
  satGroupCode,
  currency: 'MXN',
  initialBalance: 0,
  periodCharges,
  periodCredits,
  finalBalance,
  initialBalanceComputed: 0
});

const mkCfdi = (over: Partial<CfdiDocument> = {}): CfdiDocument => ({
  id: 'cfdi-1',
  companyId: 'c1',
  uuid: 'UUID-1',
  fecha: '2026-03-15',
  tipoComprobante: 'I',
  direction: 'EMITIDO',
  serie: 'A',
  folio: '1',
  emisorRfc: 'AAA010101AAA',
  emisorNombre: 'Emisor SA',
  receptorRfc: 'BBB010101BBB',
  receptorNombre: 'Receptor SA',
  conceptoPrincipal: 'Concepto',
  claveProdServ: '01010101',
  moneda: 'MXN',
  tipoCambio: 1,
  subtotal: 1000,
  descuento: 0,
  ivaTrasladado: 0,
  isrRetenido: 0,
  ivaRetenido: 0,
  total: 1000,
  metodoPago: 'PUE',
  formaPago: '03',
  usoCfdi: 'G03',
  statusSat: 'VIGENTE',
  polizaId: null,
  xmlRaw: '',
  ...over
});

describe('Ronda 18 Ola 2 — [CR-04] REP 2.0 EquivalenciaDR SAT', () => {
  test('MonedaP USD, MonedaDR MXN con EquivalenciaDR=17 y TipoCambioP=17.5', () => {
    const xml =
      `<cfdi:Comprobante TipoDeComprobante="P" Moneda="XXX">` +
      `<pago20:Pagos><pago20:Pago MonedaP="USD" TipoCambioP="17.5" Monto="100">` +
      `<pago20:DoctoRelacionado IdDocumento="UUID-DOC-1" MonedaDR="MXN" EquivalenciaDR="17" ImpPagado="1700">` +
      `<pago20:ImpuestosDR>` +
      `<pago20:TrasladosDR><pago20:TrasladoDR ImpuestoDR="002" TipoFactorDR="Tasa" ImporteDR="234.48"/></pago20:TrasladosDR>` +
      `<pago20:RetencionesDR><pago20:RetencionDR ImpuestoDR="001" ImporteDR="170"/><pago20:RetencionDR ImpuestoDR="002" ImporteDR="100"/></pago20:RetencionesDR>` +
      `</pago20:ImpuestosDR></pago20:DoctoRelacionado></pago20:Pago></pago20:Pagos></cfdi:Comprobante>`;

    const cfdi = mkCfdi({
      tipoComprobante: 'P',
      moneda: 'USD',
      tipoCambio: 17.5,
      total: 100,
      ivaTrasladado: 234.48,
      xmlRaw: xml,
      relatedDocs: [
        { idDocumento: 'UUID-DOC-1', impPagado: 1700, monedaDr: 'MXN', pagoMoneda: 'USD', pagoTipoCambio: 17.5, equivalenciaDr: 17 }
      ] as CfdiDocument['relatedDocs']
    });
    const b = computeRepDocBreakdown(cfdi, 175000, 24138);
    expect(b.entries[0]?.histMxnCents).toBe(170000);
    expect(b.entries[0]?.payMxnCents).toBe(175000);

    const retMap = parseXmlRetencionDrByDocUuid(xml, 'USD', 17.5);
    expect(retMap.get('UUID-DOC-1')).toEqual({
      isrCents: Math.round((17000 * 17.5) / 17),
      ivaCents: Math.round((10000 * 17.5) / 17)
    });
  });
});

describe('Ronda 18 Ola 2 — [CR-05 & AL-09] Nómina 1.2 2026', () => {
  const multiNominaXml =
    `<cfdi:Comprobante TipoDeComprobante="N" SubTotal="12000" Descuento="500" Total="11500">` +
    `<cfdi:Complemento>` +
    `<nomina12:Nomina Version="1.2" TipoNomina="O" FechaPago="2026-03-15" FechaInicialPago="2026-03-01" FechaFinalPago="2026-03-15" NumDiasPagados="15" TotalPercepciones="10000" TotalDeducciones="500" TotalOtrosPagos="200">` +
    `<nomina12:Receptor Curp="CURP1" NumSeguridadSocial="NSS1" NumEmpleado="E1" SalarioBaseCotApor="500" SalarioDiarioIntegrado="520"/>` +
    `<nomina12:Percepciones TotalGravado="9000" TotalExento="1000"><nomina12:Percepcion TipoPercepcion="001" Clave="001" Concepto="Sueldo" ImporteGravado="9000" ImporteExento="1000"/></nomina12:Percepciones>` +
    `<nomina12:Deducciones TotalImpuestosRetenidos="400"><nomina12:Deduccion TipoDeduccion="001" Clave="001" Concepto="IMSS" Importe="100"/></nomina12:Deducciones>` +
    `<nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Clave="002" Concepto="Subsidio" Importe="200"><nomina12:SubsidioAlEmpleo SubsidioCausado="350"/></nomina12:OtroPago></nomina12:OtrosPagos>` +
    `</nomina12:Nomina>` +
    `<nomina12:Nomina Version="1.2" TipoNomina="O" FechaPago="2026-03-15" NumDiasPagados="5" TotalPercepciones="1800" TotalDeducciones="0" TotalOtrosPagos="0">` +
    `<nomina12:Percepciones TotalGravado="1800" TotalExento="0"/>` +
    `<nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Clave="002" Concepto="Subsidio 2" Importe="0"><nomina12:SubsidioAlEmpleo SubsidioCausado="120"/></nomina12:OtroPago></nomina12:OtrosPagos>` +
    `</nomina12:Nomina>` +
    `</cfdi:Complemento>` +
    `<cfdi:Addenda><Custom TotalPercepciones="999999" SubsidioCausado="888888"><OtroPago TipoOtroPago="002" Importe="777777"/></Custom></cfdi:Addenda>` +
    `</cfdi:Comprobante>`;

  test('ignora Addenda, suma todos los nodos Nomina y separa subsidioEfectivo vs subsidioCausado', () => {
    const cfdi = mkCfdi({
      tipoComprobante: 'N',
      fecha: '2026-03-15',
      fechaPago: '2026-03-15',
      subtotal: 12000,
      descuento: 500,
      isrRetenido: 400,
      total: 11500,
      xmlRaw: multiNominaXml
    });

    const m = parseNominaCfdiMetrics(cfdi);
    expect(m.percepciones).toBe(11800);
    expect(m.gravado).toBe(10800);
    expect(m.exento).toBe(1000);
    expect(m.numDiasPagados).toBe(20);
    expect(m.subsidioEfectivo).toBe(200);
    expect(m.subsidioCausado).toBe(470);

    const summary = computePayrollPeriodSummary({ cfdis: [cfdi], trialBalance: [], ejercicio: 2026, periodo: 3 });
    expect(summary.totalPercepciones).toBe(11800);
    expect(summary.subsidioEfectivo).toBe(200);
    expect(summary.subsidioCausado).toBe(470);

    const preview = parseCfdiPreview({ ...cfdi, xmlRaw: multiNominaXml });
    expect(preview.nomina?.totalPercepciones).toBe(11800);
    expect(preview.nomina?.numDiasPagados).toBe(20);
    expect(preview.nomina?.subsidioEfectivo).toBe(200);
    expect(preview.nomina?.subsidioCausado).toBe(470);
  });
});

describe('Ronda 18 Ola 2 — [CR-10] Póliza de Nómina no muta Bancos', () => {
  const accounts: Account[] = [
    mkAcc('601-01-001', 'Sueldos y Salarios', 'GASTOS', '601.01'),
    mkAcc('102-01-001', 'Bancos', 'ACTIVO', '102.01'),
    mkAcc('216-01-001', 'ISR Retenido Salarios', 'PASIVO', '216.01'),
    mkAcc('211-01-001', 'IMSS Obrero por Pagar', 'PASIVO', '211.01')
  ];

  test('absorbe redondeo <= 5 centavos en Sueldos sin mutar Bancos', () => {
    const cfdi = mkCfdi({
      tipoComprobante: 'N',
      subtotal: 10000.0,
      isrRetenido: 1000.0,
      descuento: 200.0,
      total: 8800.03,
      xmlRaw: '<cfdi:Comprobante/>'
    });
    const res = buildPayrollNominaMovements(cfdi, accounts);
    const bankMov = res.movements.find((m) => m.accountCode === '102-01-001');
    const sueldosMov = res.movements.find((m) => m.accountCode === '601-01-001');
    expect(bankMov?.abono).toBe(8800.03);
    expect(sueldosMov?.cargo).toBe(10000.03);
  });

  test('lanza AccountingInvariantError UNBALANCED_NOMINA_CFDI si descuadre > 5 centavos', () => {
    const cfdi = mkCfdi({
      tipoComprobante: 'N',
      subtotal: 10000.0,
      isrRetenido: 1000.0,
      descuento: 200.0,
      total: 8800.1,
      xmlRaw: '<cfdi:Comprobante/>'
    });
    expect(() => buildPayrollNominaMovements(cfdi, accounts)).toThrow(AccountingInvariantError);
    try {
      buildPayrollNominaMovements(cfdi, accounts);
    } catch (e) {
      expect((e as AccountingInvariantError).code).toBe('UNBALANCED_NOMINA_CFDI');
    }
  });
});

describe('Ronda 18 Ola 2 — [AL-05, AL-06, AL-04, ME-03] Declaración Anual', () => {
  test('[AL-05] Ajuste anual por inflación excluye 206 (Anticipo de clientes) y 216.11', () => {
    const tb = [
      mkAcc('201-01-001', 'Proveedores', 'PASIVO', '201.01', 100_000),
      mkAcc('206-01-001', 'Anticipo de Clientes', 'PASIVO', '206.01', 50_000),
      mkAcc('216-11-001', 'IMSS Retenido', 'PASIVO', '216.11', 20_000)
    ];
    const inf = computeAnnualInflation(2025, [], tb, 137.949, 143.042);
    expect(inf.promedioDeudas).toBe(100_000);
  });

  test('[AL-06] Retenciones bancarias 113-02-002 / 113.03 se suman aditivamente en Anual y Provisión', () => {
    const company: Company = {
      id: 'c1', name: 'PM SA', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '06600',
      maskFormat: 'XXX-XX-XXX', currentYear: 2025, currentPeriod: 12, createdAt: '2025-01-01'
    };
    const tb = [
      mkAcc('401-01-001', 'Ingresos', 'INGRESOS', '401.01', 1_000_000, 0, 1_000_000),
      mkAcc('113-02-001', 'ISR Retenido Clientes', 'ACTIVO', '113.02', 5_000, 5_000, 0),
      mkAcc('113-02-002', 'ISR Retenido Bancos', 'ACTIVO', '113.03', 2_000, 2_000, 0)
    ];
    const summary = computeAnnualTaxSummary({
      company, ejercicio: 2025, trialBalance: tb,
      monthlyBalancesByPeriod: [{ periodo: 1, accounts: tb }],
      fixedAssetsFiscalDeduction: 0, paymentsProvisioned: 0, inputs: {}
    });
    expect(summary.determination.isrRetenidoAcreditable).toBe(7_000);

    const wp = {
      company,
      isrProvisional: { isrNetoAPagar: 10_000, isrCausado: 17_000, pagosProvisionalesPrevios: 0, isrRetenidoPeriodo: 7_000, isrRetenidoMesActual: 7_000, esResico: false }
    } as unknown as FiscalWorkpaperResponse;
    const prov = computeIsrProvisionApplication(wp, tb);
    expect(prov.isrRetAplicadoMesCents).toBe(700_000);
    expect(prov.isrRetBancosAplicadoMesCents).toBe(200_000);
  });

  test('[AL-04] RESICO PM > $3M aplica tope de tasas Art. 34 LISR', () => {
    const assets: FixedAssetRecord[] = [
      {
        id: 'fa-1', companyId: 'c1', codigo: 'EQ-1', nombre: 'Servidores', categoria: 'COMPUTO_30',
        fechaAdquisicion: '2025-01-10', cfdiUuid: null, montoOriginalInversion: 4_000_000, tasaAnualPct: 50,
        mesesDepreciadosPrevios: 0, inpcAdquisicion: 100, inpcMedioPeriodo: 100,
        cuentaActivoCode: '156-01-001', cuentaDepAcumCode: '171-01-001', cuentaGastoDepCode: '601-01-006',
        estatus: 'ACTIVO', createdAt: '2025-01-10'
      }
    ];
    const uncapped = computeAnnualFixedAssetFiscalDeduction(assets, 2025, undefined, undefined, false);
    const capped = computeAnnualFixedAssetFiscalDeduction(assets, 2025, undefined, undefined, true);
    expect(capped).toBeLessThan(uncapped);
    // 11 meses de 30% anual vs 50% anual
    expect(Math.round(capped / uncapped * 100)).toBe(60);
  });

  test('[ME-03] PF_ART152 usa tabla anual oficial Art. 152 LISR', () => {
    const pf2025 = calculateArt152AnnualPfIsr(100_000_00, 2025);
    // 100,000 MXN en 2025: bracket 75,984.55 -> cuota 4,461.94 + (100,000 - 75,984.55) * 0.1088 = 7,074.82
    expect(pf2025.isrCents).toBe(Math.round((4461.94 + (100000 - 75984.55) * 0.1088) * 100));
    const pf2026 = calculateArt152AnnualPfIsr(100_000_00, 2026);
    expect(pf2026.isrCents).toBe(Math.round((5051.37 + (100000 - 86022.11) * 0.1088) * 100));
  });
});
