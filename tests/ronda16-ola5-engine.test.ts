import { describe, expect, test } from 'bun:test';
import { parseCfdiXmlString, extractNominaOtrosPagos } from '../src/shared/cfdi-xml';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import { resolveFiscalAccount } from '../src/shared/engine/auto-poliza-account-resolver';
import { buildPayrollNominaMovements } from '../src/shared/engine/auto-poliza-nomina';
import { extractNominaPayrollSplits } from '../src/shared/engine/auto-poliza-nomina-splits';
import { parseXmlRetencionDrByDocUuid } from '../src/shared/engine/auto-poliza-rep-retention-xml';
import { computeRepDocBreakdown, buildRelatedCfdiOverridesFromRows } from '../src/shared/engine/auto-poliza-related';
import { AccountingInvariantError } from '../src/shared/engine/invariants-and-math';
import type { Account, CfdiDocument } from '../src/shared/types';

function acc(code: string, name: string, sat: string, type: Account['type'] = 'ACTIVO'): Account {
  return {
    id: `acc_${code}`,
    companyId: 'c1',
    code,
    name,
    parentCode: null,
    type,
    nature: type === 'ACTIVO' || type === 'GASTOS' ? 'DEUDORA' : 'ACREEDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: sat,
    currency: 'MXN',
    initialBalance: 0
  } as Account;
}

const CATALOG: Account[] = [
  acc('102-01-001', 'Bancos', '102.01'),
  acc('102-01-002', 'Banco Nómina', '102.01'),
  acc('105-01-099', 'Clientes nacionales', '105.01'),
  acc('107-01-001', 'Deudores diversos', '107.01'),
  acc('110-01-001', 'Subsidio al empleo por aplicar', '110.01'),
  acc('113-02-001', 'ISR acreditable retenido', '113.02'),
  acc('118-01-001', 'IVA acreditable pagado', '118.01'),
  acc('119-01-001', 'IVA pendiente de pago', '119.01'),
  acc('201-01-099', 'Proveedores nacionales', '201.01', 'PASIVO'),
  acc('211-01-001', 'Retenciones por pagar', '211.01', 'PASIVO'),
  acc('216-01-001', 'ISR retenido por pagar', '216.01', 'PASIVO'),
  acc('601-01-001', 'Sueldos y salarios', '601.01', 'GASTOS'),
  acc('601-01-010', 'Honorarios y servicios', '601.30', 'GASTOS'),
  acc('701-01-001', 'Pérdida cambiaria', '701.01', 'GASTOS'),
  acc('702-01-001', 'Utilidad cambiaria', '702.01', 'INGRESOS')
];

function mkCfdi(over: Partial<CfdiDocument>): CfdiDocument {
  return {
    id: 'cfdi1',
    uuid: 'UUID-1',
    companyId: 'c1',
    fecha: '2026-10-15',
    fechaPago: null,
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'AAA010101AAA',
    emisorNombre: 'Proveedor',
    receptorRfc: 'BBB010101BBB',
    receptorNombre: 'Empresa',
    conceptoPrincipal: 'Honorarios',
    claveProdServ: '80101500',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    metodoPago: 'PPD',
    formaPago: '99',
    usoCfdi: 'G03',
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...over
  } as CfdiDocument;
}

function catch_(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return null;
}

describe('Ronda 16 Ola 5 — P0-16 resolver sin fallback genérico', () => {
  test('banco inexistente lanza ACCOUNT_NOT_FOUND aunque exista otro ACTIVO', () => {
    const noBank = CATALOG.filter((a) => !a.code.startsWith('102'));
    const err = catch_(() => resolveFiscalAccount(noBank, 'BANCO_PRINCIPAL'));
    expect(err).toBeInstanceOf(AccountingInvariantError);
    expect((err as AccountingInvariantError).code).toBe('ACCOUNT_NOT_FOUND');
  });

  test('cartera (105/201) y 701/702 sin cuenta lanzan ACCOUNT_NOT_FOUND', () => {
    const base = CATALOG.filter((a) => !/^(105|201|701|702)/.test(a.code));
    for (const role of ['CLIENTES_NACIONALES', 'PROVEEDORES_NACIONALES', 'PERDIDA_CAMBIARIA', 'UTILIDAD_CAMBIARIA'] as const) {
      const err = catch_(() => resolveFiscalAccount(base, role));
      expect((err as AccountingInvariantError).code).toBe('ACCOUNT_NOT_FOUND');
    }
  });

  test('máscara CONTPAQi de 4 dígitos y prefijo mayor satGroupCode resuelven antes del fallback', () => {
    const mask = [{ ...acc('1020-001-0000', 'Banco BBVA', ''), satGroupCode: '' }];
    expect(resolveFiscalAccount(mask, 'BANCO_PRINCIPAL').code).toBe('1020-001-0000');
    const prefix = [acc('1-02-77', 'Cuenta bancaria Santander', '102.99')];
    expect(resolveFiscalAccount(prefix, 'BANCO_PRINCIPAL').code).toBe('1-02-77');
  });
});

describe('Ronda 16 Ola 5 — P0-18 nómina con múltiples Nomina y OtroPago', () => {
  const xml = (extra = '') =>
    `<cfdi:Comprobante TipoDeComprobante="N" SubTotal="10350" Total="9150" Descuento="400" Moneda="MXN">` +
    `<nomina12:Nomina TotalPercepciones="6000" TotalOtrosPagos="150" TotalDeducciones="600"><nomina12:Deducciones TotalImpuestosRetenidos="400" TotalOtrasDeducciones="200">` +
    `<nomina12:Deduccion TipoDeduccion="001" Importe="150"/><nomina12:Deduccion TipoDeduccion="009" Importe="40"/><nomina12:Deduccion TipoDeduccion="002" Importe="400"/>` +
    `</nomina12:Deducciones><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Importe="100"/><nomina12:OtroPago TipoOtroPago="001" Importe="50"/></nomina12:OtrosPagos></nomina12:Nomina>` +
    `<nomina12:Nomina TotalPercepciones="4000" TotalOtrosPagos="200" TotalDeducciones="460"><nomina12:Deducciones TotalImpuestosRetenidos="400" TotalOtrasDeducciones="200">` +
    `<nomina12:Deduccion TipoDeduccion="012" Importe="60"/><nomina12:Deduccion TipoDeduccion="001" Importe="140"/><nomina12:Deduccion TipoDeduccion="002" Importe="400"/>` +
    `</nomina12:Deducciones><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="003" Importe="200"/></nomina12:OtrosPagos></nomina12:Nomina>${extra}` +
    `</cfdi:Comprobante>`;

  test('extractNominaOtrosPagos y splits recorren todos los nodos', () => {
    expect(extractNominaOtrosPagos(xml())).toBe(350);
    const s = extractNominaPayrollSplits(xml());
    expect(s.subsidioCents).toBe(10000);
    expect(s.isrReintegroCents).toBe(5000);
    expect(s.viaticosCents).toBe(20000);
    expect(s.deduccion211Cents).toBe(4000);
    expect(s.deduccion107Cents).toBe(6000);
  });

  test('parseCfdiXmlString acumula totales de todos los nodos Nomina', () => {
    const parsed = parseCfdiXmlString(xml());
    expect(parsed.otrosPagosNomina).toBe(350);
    expect(parsed.subtotal).toBe(10350);
    expect(parsed.isrRetenido).toBe(800);
  });

  test('póliza clasifica OtroPago 002/001/003 y deducciones 009/012', () => {
    const cfdi = mkCfdi({
      tipoComprobante: 'N',
      direction: 'EMITIDO',
      subtotal: 10350,
      descuento: 400,
      isrRetenido: 800,
      ivaTrasladado: 0,
      total: 9150,
      metodoPago: 'PUE',
      xmlRaw: xml()
    });
    const { movements } = buildPayrollNominaMovements(cfdi, CATALOG);
    const sum = (code: string, side: 'cargo' | 'abono') =>
      movements.filter((m) => m.accountCode === code).reduce((s, m) => s + m[side], 0);
    expect(sum('110-01-001', 'cargo')).toBe(100);
    expect(sum('216-01-001', 'cargo')).toBe(50);
    expect(sum('216-01-001', 'abono')).toBe(800);
    expect(sum('107-01-001', 'cargo')).toBe(200);
    expect(sum('107-01-001', 'abono')).toBe(60);
    expect(sum('211-01-001', 'abono')).toBeGreaterThanOrEqual(40);
    const cargo = movements.reduce((s, m) => s + m.cargo, 0);
    const abono = movements.reduce((s, m) => s + m.abono, 0);
    expect(Math.round(cargo * 100)).toBe(Math.round(abono * 100));
  });
});

describe('Ronda 16 Ola 5 — P2-06 solo IEPS sin IVA', () => {
  test('taxBreakdown.baseExento recibe la base cuando solo hay IEPS 003', () => {
    const xml =
      `<cfdi:Comprobante TipoDeComprobante="I" SubTotal="100" Total="108" Moneda="MXN">` +
      `<cfdi:Conceptos><cfdi:Concepto Importe="100" ObjetoImp="02"/></cfdi:Conceptos>` +
      `<cfdi:Impuestos TotalImpuestosTrasladados="8"><cfdi:Traslados>` +
      `<cfdi:Traslado Base="100" Impuesto="003" TipoFactor="Tasa" TasaOCuota="0.080000" Importe="8"/>` +
      `</cfdi:Traslados></cfdi:Impuestos></cfdi:Comprobante>`;
    const tb = parseCfdiXmlString(xml).taxBreakdown;
    expect(tb?.baseExento).toBe(100);
    expect(tb?.base0).toBe(0);
    expect(tb?.ieps).toBe(8);
  });
});

describe('Ronda 16 Ola 5 — P1-04 REP multimoneda y RetencionDR', () => {
  const repXml = (monedaP: string, monedaDr: string, eq: string) =>
    `<cfdi:Comprobante TipoDeComprobante="P" Moneda="XXX"><pago20:Pagos><pago20:Pago MonedaP="${monedaP}" TipoCambioP="17" Monto="100">` +
    `<pago20:DoctoRelacionado IdDocumento="uuid-doc-1" MonedaDR="${monedaDr}" EquivalenciaDR="${eq}" ImpPagado="1700">` +
    `<pago20:ImpuestosDR><pago20:RetencionesDR><pago20:RetencionDR ImpuestoDR="001" ImporteDR="170"/>` +
    `<pago20:RetencionDR ImpuestoDR="002" ImporteDR="100"/></pago20:RetencionesDR></pago20:ImpuestosDR>` +
    `</pago20:DoctoRelacionado></pago20:Pago></pago20:Pagos></cfdi:Comprobante>`;

  test('RetencionDR por documento se lee del XML en MXN', () => {
    const m = parseXmlRetencionDrByDocUuid(repXml('MXN', 'MXN', '1'), 'MXN', 1);
    expect(m.get('UUID-DOC-1')).toEqual({ isrCents: 17000, ivaCents: 10000 });
    const usd = parseXmlRetencionDrByDocUuid(repXml('USD', 'USD', '1'), 'USD', 17);
    expect(usd.get('UUID-DOC-1')?.isrCents).toBe(Math.round(17000 * 17));
  });

  test('MonedaP USD y MonedaDR MXN: hist = ImpPagado MXN, pago = ImpPagado*Equiv*TC', () => {
    const cfdi = mkCfdi({
      tipoComprobante: 'P',
      moneda: 'USD',
      tipoCambio: 17,
      total: 100,
      ivaTrasladado: 0,
      relatedDocs: [
        {
          idDocumento: 'UUID-DOC-1',
          impPagado: 1700,
          monedaDr: 'MXN',
          pagoMoneda: 'USD',
          pagoTipoCambio: 17,
          equivalenciaDr: 1 / 17
        }
      ] as CfdiDocument['relatedDocs']
    });
    const b = computeRepDocBreakdown(cfdi, 170000, 0);
    expect(b.entries[0]?.histMxnCents).toBe(170000);
    expect(b.entries[0]?.payMxnCents).toBe(170000);
  });

  test('deductiblePct de CFDI relacionado aplica también a Tipo E', () => {
    const o = buildRelatedCfdiOverridesFromRows([{ uuid: 'u1', metodo_pago: 'PPD', deductible_pct: 50 }], 'E', 1);
    expect(o.deductiblePct).toBe(50);
  });
});

describe('Ronda 16 Ola 5 — P1-03 Tipo E', () => {
  test('NC sobre PPD ignora override manual a 102 Bancos y usa Proveedores', () => {
    const cfdi = mkCfdi({ tipoComprobante: 'E', metodoPago: 'PUE', formaPago: '03', uuidRelacionado: 'U1' });
    const plan = buildAutoPolizaPlan(cfdi, CATALOG, {
      relatedIsPpd: true,
      counterAccountCode: '102-01-001'
    });
    expect(plan.movements.some((m) => m.accountCode.startsWith('102'))).toBe(false);
    expect(plan.movements.some((m) => m.accountCode === '201-01-099')).toBe(true);
    expect(plan.isBalanced).toBe(true);
  });

  test('NC USD con TC histórico distinto genera 701/702', () => {
    const cfdi = mkCfdi({
      tipoComprobante: 'E',
      moneda: 'USD',
      tipoCambio: 18,
      subtotal: 100,
      ivaTrasladado: 16,
      total: 116,
      metodoPago: 'PPD',
      uuidRelacionado: 'U1'
    });
    const plan = buildAutoPolizaPlan(cfdi, CATALOG, {
      relatedIsPpd: true,
      relatedDocsMetaByUuid: { U1: { moneda: 'USD', tipoCambio: 17 } } as never
    });
    expect(plan.movements.some((m) => m.accountCode === '702-01-001' || m.accountCode === '701-01-001')).toBe(true);
    expect(plan.isBalanced).toBe(true);
  });

  test('deductiblePct del CFDI relacionado se respeta en NC recibida', () => {
    const cfdi = mkCfdi({ tipoComprobante: 'E', metodoPago: 'PPD', uuidRelacionado: 'U1' });
    const plan = buildAutoPolizaPlan(cfdi, [...CATALOG, acc('801-01-001', 'Gastos no deducibles', '801.01', 'GASTOS')], {
      relatedIsPpd: true,
      relatedDocsMetaByUuid: { U1: { moneda: 'MXN', deductiblePct: 50 } } as never
    });
    expect(plan.movements.some((m) => m.accountCode.startsWith('801'))).toBe(true);
  });
});
