import { describe, expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import { buildSatAnexo24Xml, type SatXmlType } from '../src/shared/sat-anexo24';
import { validateAnexo24XmlXsd } from '../src/shared/sat-anexo24-zip';
import type { AccountWithBalance, Company, Poliza } from '../src/shared/types';

const XSD_DIR = resolve(import.meta.dir, 'fixtures/xsd/anexo24');
const CATALOG_PATH = join(XSD_DIR, 'catalog.xml');

const XSD_FILES: Record<SatXmlType, string> = {
  catalogo: join(XSD_DIR, 'CatalogoCuentas_1_3.xsd'),
  balanza: join(XSD_DIR, 'BalanzaComprobacion_1_3.xsd'),
  polizas: join(XSD_DIR, 'PolizasPeriodo_1_3.xsd'),
  auxiliar_folios: join(XSD_DIR, 'AuxiliarFolios_1_3.xsd'),
  auxiliar_cuentas: join(XSD_DIR, 'AuxiliarCtas_1_3.xsd')
};

function hasXmllint(): boolean {
  try {
    const res = Bun.spawnSync(['xmllint', '--version'], { stdout: 'ignore', stderr: 'ignore' });
    return res.exitCode === 0;
  } catch {
    return false;
  }
}

const XMLLINT_AVAILABLE = hasXmllint();
if (!XMLLINT_AVAILABLE && process.env.CI === 'true') {
  throw new Error('xmllint is required in CI (CI=true) to validate Anexo 24 v1.3 XSDs.');
}
if (!XMLLINT_AVAILABLE) {
  console.warn('[anexo24-xsd-validation] xmllint not installed locally; skipping native XSD schema checks.');
}

function assertValidAgainstXsd(type: SatXmlType, xml: string): void {
  if (!XMLLINT_AVAILABLE) return;
  const res = Bun.spawnSync(
    ['xmllint', '--nonet', '--noout', '--schema', XSD_FILES[type], '-'],
    {
      stdin: Buffer.from(xml, 'utf8'),
      env: { ...process.env, XML_CATALOG_FILES: CATALOG_PATH },
      stdout: 'pipe',
      stderr: 'pipe'
    }
  );
  if (res.exitCode !== 0) {
    const stderr = Buffer.from(res.stderr).toString('utf8');
    throw new Error(`xmllint XSD validation failed for ${type}:\n${stderr}`);
  }
  expect(res.exitCode).toBe(0);
}

const sampleCompany: Company = {
  id: 'comp_xsd_test',
  name: 'EMPRESA PRUEBA & ASOCIADOS S.A. DE C.V.',
  rfc: 'EPA2001019K2',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01'
};

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc_100',
    companyId: 'comp_xsd_test',
    code: '100-00-000',
    name: 'ACTIVO',
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 1,
    isAffectable: false,
    satGroupCode: '100',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 100000,
    periodCharges: 23200,
    periodCredits: 11600,
    finalBalance: 111600
  },
  {
    id: 'acc_102',
    companyId: 'comp_xsd_test',
    code: '102-01-001',
    name: 'Bancos Nacionales & "Operación" <MXN>',
    parentCode: '100-00-000',
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 2,
    isAffectable: true,
    satGroupCode: '102.01',
    currency: 'MXN',
    initialBalance: 100000,
    initialBalanceComputed: 100000,
    periodCharges: 23200,
    periodCredits: 11600,
    finalBalance: 111600
  },
  {
    id: 'acc_401',
    companyId: 'comp_xsd_test',
    code: '401-01-001',
    name: 'Ingresos por Servicios',
    parentCode: null,
    type: 'INGRESOS',
    nature: 'ACREEDORA',
    level: 2,
    isAffectable: true,
    satGroupCode: '401.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 20000,
    finalBalance: 20000
  },
  {
    id: 'acc_601',
    companyId: 'comp_xsd_test',
    code: '601-01-001',
    name: 'Gastos Generales <Operativos>',
    parentCode: null,
    type: 'GASTOS',
    nature: 'DEUDORA',
    level: 2,
    isAffectable: true,
    satGroupCode: '601.84',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 11600,
    periodCredits: 0,
    finalBalance: 11600
  }
];

const closedYearAccounts: AccountWithBalance[] = sampleAccounts.map((acc) =>
  acc.type === 'INGRESOS' || acc.type === 'GASTOS'
    ? { ...acc, finalBalance: 0 }
    : acc
);

const samplePolizas: Poliza[] = [
  {
    id: 'pol_ing_1',
    companyId: 'comp_xsd_test',
    tipo: 'INGRESO',
    folio: 1,
    fecha: '2026-10-15',
    ejercicio: 2026,
    periodo: 10,
    concepto: 'Cobro factura & servicios <A>',
    cfdiUuid: '11111111-2222-4333-8444-555555555555',
    origin: 'MANUAL',
    totalCargos: 23200,
    totalAbonos: 23200,
    isBalanced: true,
    createdAt: '2026-10-15',
    movements: [
      {
        id: 'mov_1',
        polizaId: 'pol_ing_1',
        accountId: 'acc_102',
        accountCode: '102-01-001',
        accountName: 'Bancos Nacionales & "Operación" <MXN>',
        referencia: 'SPEI-001',
        concepto: 'Depósito transferencia',
        cargo: 23200,
        abono: 0,
        cfdiUuid: '11111111-2222-4333-8444-555555555555',
        rfcContraparte: 'CLI900101AA1',
        paymentMethodSat: '03',
        bankCodeOri: '012',
        accountOri: '0123456789',
        bankCodeDest: '014',
        accountDest: '9876543210',
        beneficiaryName: 'EMPRESA PRUEBA & ASOCIADOS'
      },
      {
        id: 'mov_2',
        polizaId: 'pol_ing_1',
        accountId: 'acc_401',
        accountCode: '401-01-001',
        accountName: 'Ingresos por Servicios',
        referencia: 'FAC-001',
        concepto: 'Servicios profesionales',
        cargo: 0,
        abono: 23200,
        cfdiUuid: null
      }
    ]
  },
  {
    id: 'pol_egr_2',
    companyId: 'comp_xsd_test',
    tipo: 'EGRESO',
    folio: 2,
    fecha: '2026-10-20',
    ejercicio: 2026,
    periodo: 10,
    concepto: 'Pago software extranjero "Cloud"',
    cfdiUuid: 'INV-EXT-2026-001',
    origin: 'MANUAL',
    totalCargos: 11600,
    totalAbonos: 11600,
    isBalanced: true,
    createdAt: '2026-10-20',
    movements: [
      {
        id: 'mov_3',
        polizaId: 'pol_egr_2',
        accountId: 'acc_601',
        accountCode: '601-01-001',
        accountName: 'Gastos Generales <Operativos>',
        referencia: 'INV-EXT-2026-001',
        concepto: 'Licencia anual',
        cargo: 11600,
        abono: 0,
        cfdiUuid: 'INV-EXT-2026-001',
        rfcContraparte: 'XEXX010101000',
        cfdiMoneda: 'USD',
        cfdiTipoCambio: 20
      },
      {
        id: 'mov_4',
        polizaId: 'pol_egr_2',
        accountId: 'acc_102',
        accountCode: '102-01-001',
        accountName: 'Bancos Nacionales & "Operación" <MXN>',
        referencia: 'SPEI-002',
        concepto: 'Pago SPEI extranjero',
        cargo: 0,
        abono: 11600,
        cfdiUuid: null,
        rfcContraparte: 'XEXX010101000',
        paymentMethodSat: '03',
        bankCodeOri: '012',
        accountOri: '0123456789'
      }
    ]
  }
];

describe('SAT Anexo 24 v1.3 — Official XSD Schema Validation', () => {
  test('Catálogo de Cuentas (CT.xml) conforms to CatalogoCuentas_1_3.xsd', () => {
    const res = buildSatAnexo24Xml(sampleCompany, 2026, 10, 'catalogo', sampleAccounts);
    expect(validateAnexo24XmlXsd('catalogo', res.xml).isValid).toBe(true);
    assertValidAgainstXsd('catalogo', res.xml);
  });

  test('Balanza Normal (BN.xml) and Complementaria (BC.xml) conform to BalanzaComprobacion_1_3.xsd', () => {
    const bn = buildSatAnexo24Xml(sampleCompany, 2026, 10, 'balanza', sampleAccounts, [], { tipoEnvio: 'N' });
    expect(validateAnexo24XmlXsd('balanza', bn.xml, { tipoEnvio: 'N' }).isValid).toBe(true);
    assertValidAgainstXsd('balanza', bn.xml);

    const bc = buildSatAnexo24Xml(sampleCompany, 2026, 10, 'balanza', sampleAccounts, [], {
      tipoEnvio: 'C',
      fechaModBal: '2026-11-05'
    });
    expect(
      validateAnexo24XmlXsd('balanza', bc.xml, { tipoEnvio: 'C', fechaModBal: '2026-11-05' }).isValid
    ).toBe(true);
    assertValidAgainstXsd('balanza', bc.xml);
  });

  test('Balanza Mes 13 (Cierre) conforms to BalanzaComprobacion_1_3.xsd', () => {
    const b13 = buildSatAnexo24Xml(sampleCompany, 2026, 13, 'balanza', closedYearAccounts, [], {
      tipoEnvio: 'N'
    });
    expect(validateAnexo24XmlXsd('balanza', b13.xml, { tipoEnvio: 'N' }).isValid).toBe(true);
    assertValidAgainstXsd('balanza', b13.xml);
  });

  test('Pólizas (PL.xml) with CompNal, CompExt, Bank Nodes and TipoSolicitud AF/DE conform to PolizasPeriodo_1_3.xsd', () => {
    const plAf = buildSatAnexo24Xml(sampleCompany, 2026, 10, 'polizas', sampleAccounts, samplePolizas, {
      tipoSolicitud: 'AF',
      numOrden: 'ABC1234567/01'
    });
    expect(
      validateAnexo24XmlXsd('polizas', plAf.xml, { tipoSolicitud: 'AF', numOrden: 'ABC1234567/01' }).isValid
    ).toBe(true);
    assertValidAgainstXsd('polizas', plAf.xml);

    const plDe = buildSatAnexo24Xml(sampleCompany, 2026, 10, 'polizas', sampleAccounts, samplePolizas, {
      tipoSolicitud: 'DE',
      numTramite: 'DE202600000001'
    });
    expect(
      validateAnexo24XmlXsd('polizas', plDe.xml, { tipoSolicitud: 'DE', numTramite: 'DE202600000001' }).isValid
    ).toBe(true);
    assertValidAgainstXsd('polizas', plDe.xml);
  });

  test('Auxiliar de Folios (XF.xml) conforms to AuxiliarFolios_1_3.xsd', () => {
    const xf = buildSatAnexo24Xml(sampleCompany, 2026, 10, 'auxiliar_folios', sampleAccounts, samplePolizas, {
      tipoSolicitud: 'AF',
      numOrden: 'ABC1234567/01'
    });
    expect(
      validateAnexo24XmlXsd('auxiliar_folios', xf.xml, { tipoSolicitud: 'AF', numOrden: 'ABC1234567/01' }).isValid
    ).toBe(true);
    assertValidAgainstXsd('auxiliar_folios', xf.xml);
  });

  test('Auxiliar de Cuentas (XC.xml) conforms to AuxiliarCtas_1_3.xsd', () => {
    const xc = buildSatAnexo24Xml(sampleCompany, 2026, 10, 'auxiliar_cuentas', sampleAccounts, samplePolizas, {
      tipoSolicitud: 'DE',
      numTramite: 'DE202600000001'
    });
    expect(
      validateAnexo24XmlXsd('auxiliar_cuentas', xc.xml, { tipoSolicitud: 'DE', numTramite: 'DE202600000001' }).isValid
    ).toBe(true);
    assertValidAgainstXsd('auxiliar_cuentas', xc.xml);
  });

  test('validateAnexo24XmlXsd rejects malformed XML and wrong root/namespace', () => {
    const malformed = '<?xml version="1.0"?><BCE:Balanza Version="1.3"><unclosed></BCE:Balanza>';
    const malformedRes = validateAnexo24XmlXsd('balanza', malformed);
    expect(malformedRes.isValid).toBe(false);
    expect(malformedRes.errors.some((e) => /XML mal formado/i.test(e))).toBe(true);

    const wrongNs =
      '<?xml version="1.0" encoding="UTF-8"?><BCE:Balanza xmlns:BCE="http://wrong.example.com" Version="1.3" RFC="EPA2001019K2" Mes="10" Anio="2026" TipoEnvio="N"><BCE:Ctas NumCta="102-01-001" SaldoIni="0.00" Debe="0.00" Haber="0.00" SaldoFin="0.00"/></BCE:Balanza>';
    const wrongNsRes = validateAnexo24XmlXsd('balanza', wrongNs);
    expect(wrongNsRes.isValid).toBe(false);
    expect(wrongNsRes.errors.some((e) => /namespace|esquema/i.test(e))).toBe(true);
  });
});
