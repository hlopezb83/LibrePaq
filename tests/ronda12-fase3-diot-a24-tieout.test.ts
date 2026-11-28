import './setup-test-db';
import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { buildDiot54BatchLine, resolveDiotDocAmounts } from '../src/shared/engine/diot-txt';
import { computeThreeWayTieout } from '../src/shared/engine/three-way-tieout.engine';
import { detectCancelledCfdisWithLivePoliza } from '../src/shared/engine/three-way-tieout.helpers';
import { buildSatAnexo24Xml } from '../src/shared/sat-anexo24';
import { filterBalanzaXmlClientSide, validateAnexo24XmlXsd } from '../src/shared/sat-anexo24-zip';
import { reportsRoutes } from '../src/server/routes/reports.routes';
import {
  createCompanyRecord,
  createPolizaTransaction,
  deleteCompanyRecord,
  getAccounts,
  initDatabase,
  insertParsedCfdiRecord,
  upsertThirdPartyRecord
} from '../src/server/db';
import type {
  AccountWithBalance,
  CfdiDocument,
  Company,
  Poliza,
  ThirdPartyRecord
} from '../src/shared/types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r12_f3',
    rfc: 'R12260101AA1',
    name: 'Empresa Ronda 12 Fase 3 S.A. de C.V.',
    regimenFiscal: '601',
    codigoPostal: '06700',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 6,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeSeedTb(companyId = 'comp_r12_f3'): AccountWithBalance[] {
  return BASE_COMPANY_ACCOUNTS.map((a) => ({
    ...a,
    id: `acc_${a.code}`,
    companyId,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  }));
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi_r12_1',
    companyId: 'comp_r12_f3',
    uuid: '11111111-1111-4111-8111-111111111111',
    fecha: '2026-06-15',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PRO010101AA1',
    emisorNombre: 'Proveedor Nacional S.A.',
    receptorRfc: 'R12260101AA1',
    receptorNombre: 'Empresa Ronda 12',
    conceptoPrincipal: 'Servicios generales',
    claveProdServ: '81112100',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1_000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1_160,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    uuidRelacionado: null,
    statusSat: 'VIGENTE',
    polizaId: 'pol_1',
    xmlRaw: '',
    ...overrides
  };
}

describe('Ronda 12 Fase 3 — Regresiones DIOT 54, Anexo 24 v1.3 y Amarre 3-Vías', () => {
  test('Bug 1 & 2: DIOT acumula IVA 8% con existing, separa IVA acreditable de importaciones (C24/C26), corrige C44/C45 y suma importaciones', () => {
    const company = makeCompany();
    const tpImport: ThirdPartyRecord = {
      id: 'tp_imp',
      companyId: company.id,
      rfc: 'IMP010101AA1',
      nombre: 'Agencia Aduanal Norte',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-001',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '07' as ThirdPartyRecord['tipoOperacionDiot'],
      tasaIvaDefault: 16,
      estatus69B: 'LIMPIO',
      updatedAt: '2026-06-01T00:00:00Z'
    };
    const cfdis: CfdiDocument[] = [
      // Mismo proveedor nacional Frontera Norte con 2 facturas al 8% (prueba acumulador Bug 1)
      makeCfdi({
        id: 'c_8a',
        uuid: 'AAAA1111-1111-4111-8111-111111111111',
        emisorRfc: 'FRN010101AA1',
        emisorNombre: 'Proveedor Frontera 8%',
        subtotal: 1_000,
        ivaTrasladado: 80,
        total: 1_080,
        polizaId: 'p1',
        taxBreakdown: { base16: 0, iva16: 0, base8: 1_000, iva8: 80, base0: 0, baseExento: 0, ieps: 0 }
      }),
      makeCfdi({
        id: 'c_8b',
        uuid: 'AAAA2222-2222-4222-8222-222222222222',
        emisorRfc: 'FRN010101AA1',
        emisorNombre: 'Proveedor Frontera 8%',
        subtotal: 2_000,
        ivaTrasladado: 160,
        total: 2_160,
        polizaId: 'p2',
        taxBreakdown: { base16: 0, iva16: 0, base8: 2_000, iva8: 160, base0: 0, baseExento: 0, ieps: 0 }
      }),
      // Importación tangible (op '07')
      makeCfdi({
        id: 'c_imp_t',
        uuid: 'BBBB1111-1111-4111-8111-111111111111',
        emisorRfc: 'IMP010101AA1',
        emisorNombre: 'Agencia Aduanal Norte',
        conceptoPrincipal: 'Pedimento aduanal 123',
        subtotal: 5_000,
        ivaTrasladado: 800,
        total: 5_800,
        polizaId: 'p3'
      }),
      // Importación intangible (op '08') con deducibilidad 50% y prorrata 0.8
      makeCfdi({
        id: 'c_imp_i',
        uuid: 'CCCC1111-1111-4111-8111-111111111111',
        emisorRfc: 'INT010101AA1',
        emisorNombre: 'Licencias Intangibles SA',
        conceptoPrincipal: 'Importación de servicios técnicos',
        subtotal: 4_000,
        ivaTrasladado: 640,
        total: 4_640,
        deductiblePct: 50,
        polizaId: 'p4'
      })
    ];

    const diot = computeDiotReportData({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis,
      polizaIdsInPeriod: new Set(['p1', 'p2', 'p3', 'p4']),
      trialBalance: makeSeedTb(company.id),
      thirdParties: [tpImport],
      prorationFactor: 0.8
    });

    const row8 = diot.rows.find((r) => r.rfc === 'FRN010101AA1')!;
    // Bug 1: 80*0.8 + 160*0.8 = 64 + 128 = 192 (acumulado real, no solo 128)
    expect(row8.ivaAcreditable16).toBeCloseTo(192, 2);

    const rowImpT = diot.rows.find((r) => r.rfc === 'IMP010101AA1')!;
    const colsT = rowImpT.batchLine.split('|');
    expect(colsT[13]).toBe('5000'); // C14 importaciones tangibles
    expect(colsT[24]).toBe('640');  // C25 IVA acred imp tangibles proporcional (800 * 0.8)
    expect(colsT[23]).toBe('');     // C24 íntegro vacío cuando aplica proporción
    expect(colsT[21]).toBe('');     // No mezclado en C22 nacional

    const rowImpI = diot.rows.find((r) => r.rfc === 'INT010101AA1')!;
    const colsI = rowImpI.batchLine.split('|');
    expect(colsI[15]).toBe('4000'); // C16 importaciones intangibles
    expect(colsI[26]).toBe('256');  // C27 IVA acred imp intangibles proporcional (640 * 0.5 * 0.8)
    expect(colsI[25]).toBe('');     // C26 íntegro vacío cuando aplica proporción
    expect(colsI[21]).toBe('');     // No mezclado en C22 nacional
    expect(colsI[43]).toBe('64');   // C44 ivaNoAcreditableImportacionesIntangiblesProrrata (320 * 0.2)
    expect(colsI[44]).toBe('320');  // C45 ivaNoAcreditableImportacionesIntangiblesNoRequisitos (640 * 0.5)
    expect(colsI[46]).toBe('');     // Sin índice erróneo cols[46]

    // Bug 2: totales incluyen importaciones tangibles e intangibles (3,000 + 5,000 + 4,000)
    expect(diot.totals.actosPagados16).toBe(12_000);
  });

  test('Bug 4: DIOT Notas de Crédito restan los 8 campos ivaNoAcreditable* y envían devoluciones op 07/08 a C15/C17', () => {
    const company = makeCompany();
    const cfdis: CfdiDocument[] = [
      makeCfdi({
        id: 'c_orig',
        uuid: 'DDDD1111-1111-4111-8111-111111111111',
        emisorRfc: 'IMP010101AA1',
        emisorNombre: 'Aduana',
        conceptoPrincipal: 'Pedimento 1',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        total: 11_600,
        deductiblePct: 50,
        polizaId: 'p1'
      }),
      makeCfdi({
        id: 'c_nc',
        uuid: 'DDDD2222-2222-4222-8222-222222222222',
        tipoComprobante: 'E',
        emisorRfc: 'IMP010101AA1',
        emisorNombre: 'Aduana',
        conceptoPrincipal: 'Devolución pedimento 1',
        subtotal: 4_000,
        ivaTrasladado: 640,
        total: 4_640,
        deductiblePct: 50,
        polizaId: 'p2'
      })
    ];
    const tp: ThirdPartyRecord = {
      id: 'tp_07',
      companyId: company.id,
      rfc: 'IMP010101AA1',
      nombre: 'Aduana',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-001',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '07' as ThirdPartyRecord['tipoOperacionDiot'],
      tasaIvaDefault: 16,
      estatus69B: 'LIMPIO',
      updatedAt: '2026-06-01T00:00:00Z'
    };
    const diot = computeDiotReportData({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis,
      polizaIdsInPeriod: new Set(['p1', 'p2']),
      trialBalance: makeSeedTb(company.id),
      thirdParties: [tp],
      prorationFactor: 0.8
    });
    const cols = diot.rows[0]!.batchLine.split('|');
    expect(cols[12]).toBe('');     // No va a C13 nacional
    expect(cols[13]).toBe('10000');
    expect(cols[14]).toBe('4000'); // C15 devoluciones importaciones tangibles
    // Prorrata neta: (800*0.2 - 320*0.2) = 160 - 64 = 96
    expect(cols[39]).toBe('96');
    // IVA no acreditable no requisitos neto: (1600*0.5 - 640*0.5) = 800 - 320 = 480
    expect(cols[40]).toBe('480');

    const line08 = buildDiot54BatchLine({
      rfc: 'EXT010101AA1',
      nombre: 'SaaS Intangibles',
      tipoTercero: '04',
      tipoOperacion: '08',
      actosPagados16: 0,
      importacionesIntangibles16: 5_000,
      devolucionesMxn: 1_200,
      ivaAcreditable16: 0,
      ivaRetenido: 0
    }).split('|');
    expect(line08[12]).toBe('');
    expect(line08[16]).toBe('1200'); // C17 devoluciones importaciones intangibles
  });

  test('Bug 5 & 6: DIOT GASTO_SIN_CFDI es 04+PUE+polizaId, extranjeros sin IVA van a C53 (no C51) y fallback 208 ignora pago mes previo en 213-01-001', () => {
    const company = makeCompany();
    const cfdis: CfdiDocument[] = [
      // GASTO_SIN_CFDI contabilizado y PUE -> tipoTercero '04', sin 'USA'
      makeCfdi({
        id: 'gsc_1',
        uuid: 'NOCFDI-20260615-ABC1',
        emisorRfc: 'XAXX010101000',
        emisorNombre: 'Gastos Menores Caja',
        isForeignNoCfdi: true,
        metodoPago: 'PUE',
        subtotal: 500,
        ivaTrasladado: 0,
        total: 500,
        polizaId: 'p_gsc'
      }),
      // Extranjero sin polizaId (no debe entrar en DIOT)
      makeCfdi({
        id: 'ext_unposted',
        uuid: 'EXT-UNPOSTED-1',
        emisorRfc: 'XEXX010101000',
        emisorNombre: 'Notion Labs',
        isForeignNoCfdi: true,
        metodoPago: 'PUE',
        subtotal: 900,
        ivaTrasladado: 0,
        total: 900,
        polizaId: null
      }),
      // Extranjero PPD aunque tenga polizaId (no pagado -> no entra en DIOT)
      makeCfdi({
        id: 'ext_ppd',
        uuid: 'EXT-PPD-1',
        emisorRfc: 'XEXX010101000',
        emisorNombre: 'Figma Inc',
        isForeignNoCfdi: true,
        metodoPago: 'PPD',
        subtotal: 1_200,
        ivaTrasladado: 0,
        total: 1_200,
        polizaId: 'p_ext_ppd'
      }),
      // Extranjero real pagado PUE + polizaId sin IVA -> debe ir a C53 (cols[52]), no C51 (cols[50])
      makeCfdi({
        id: 'ext_ok',
        uuid: 'EXT-AWS-1',
        emisorRfc: 'XEXX010101000',
        emisorNombre: 'AWS EMEA SARL',
        isForeignNoCfdi: true,
        metodoPago: 'PUE',
        subtotal: 2_500,
        ivaTrasladado: 0,
        total: 2_500,
        polizaId: 'p_ext_ok',
        taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 2_500, baseExento: 0, ieps: 0 }
      })
    ];

    // Bug 6: 208-01-001 neteado a 0 pero 213-01-001 solo tiene periodCharges > 0 (pago mes anterior, periodCredits = 0)
    const tbPaidPrev = makeSeedTb(company.id).map((a) => {
      if (a.code === '208-01-001') return { ...a, periodCredits: 1_600, periodCharges: 1_600 };
      if (a.code === '213-01-001') return { ...a, periodCharges: 3_000, periodCredits: 0 };
      return a;
    });

    const diot = computeDiotReportData({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis,
      polizaIdsInPeriod: new Set(['p_gsc', 'p_ext_ppd', 'p_ext_ok']),
      trialBalance: tbPaidPrev
    });

    expect(diot.rows).toHaveLength(2);
    const gscRow = diot.rows.find((r) => r.rfc === 'XAXX010101000')!;
    expect(gscRow.tipoTercero).toBe('04');
    const gscCols = gscRow.batchLine.split('|');
    expect(gscCols[2]).toBe('XAXX010101000');
    expect(gscCols[5]).toBe(''); // No 'USA'

    const extRow = diot.rows.find((r) => r.nombre === 'AWS EMEA SARL')!;
    const extCols = extRow.batchLine.split('|');
    expect(extCols[50]).toBe('');     // No Tasa 0%
    expect(extCols[52]).toBe('2500'); // C53 actosNoObjetoExtranjero

    expect(diot.totals.ivaTrasladadoCobrado).toBe(0);

    // Explícito ObjetoImp '02' con base0 en extranjero sí va a Tasa 0% (C51)
    const explicitZero = resolveDiotDocAmounts(
      makeCfdi({
        emisorRfc: 'XEXX010101000',
        ivaTrasladado: 0,
        subtotal: 700,
        taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 700, baseExento: 0, ieps: 0, objetoImp: '02' }
      }),
      undefined,
      { isForeign: true }
    );
    expect(explicitZero.baseCero).toBe(700);
    expect(explicitZero.actosNoObjetoExtranjero).toBe(0);
  });

  test('Bug 3, 7, 8, 9: Anexo 24 RFC con &, pagos explícitos/CtaOri/c_Banco, P12+P13 NumUnIdenPol único, N2/omitZero/801-* y CompExt/TaxID', () => {
    const companyAmp = makeCompany({ rfc: 'S&M010101AA1' });
    const tb = makeSeedTb(companyAmp.id).map((a) => {
      if (a.code === '102-01-001') return { ...a, initialBalanceComputed: 10_000, finalBalance: 10_000 };
      if (a.code === '801-01-002') return { ...a, periodCharges: 500, finalBalance: 500 };
      return a;
    });
    // Caso donde cuenta padre 102-00-000 tiene saldo 0 en TB pero su hijo 102-01-001 es no cero
    const tbUnrolledParent = tb.map((a) =>
      a.code === '102-00-000'
        ? { ...a, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 }
        : a
    );
    const bn = buildSatAnexo24Xml(companyAmp, 2026, 6, 'balanza', tbUnrolledParent, [], {
      balanzaLevel: 'N2',
      omitZeroAccounts: true
    });
    // Bug 3: RFC="S&amp;M010101AA1" pasa validateAnexo24XmlXsd
    const valOk = validateAnexo24XmlXsd('balanza', bn.xml);
    expect(valOk.errors.some((e) => e.includes('RFC'))).toBe(false);
    // Bug 9: N2 incluye level <= 3 (102-00-000 y 102-01-001) y omitZero conserva padre de hijo no cero
    expect(bn.xml).toContain('NumCta="102-00-000"');
    expect(bn.xml).toContain('NumCta="102-01-001"');
    // Client-side filter también preserva 102-01-001 y padre 102-00-000
    const bnAll = buildSatAnexo24Xml(companyAmp, 2026, 6, 'balanza', tbUnrolledParent);
    const filteredClient = filterBalanzaXmlClientSide(bnAll.xml, { balanzaLevel: 'N2', omitZeroAccounts: true });
    expect(filteredClient).toContain('NumCta="102-00-000"');
    expect(filteredClient).toContain('NumCta="102-01-001"');

    // Bug 9: Mes 13 con 801-01-002 abierta falla XSD Mes 13
    const bn13 = buildSatAnexo24Xml(companyAmp, 2026, 13, 'balanza', tb);
    const val13 = validateAnexo24XmlXsd('balanza', bn13.xml);
    expect(val13.isValid).toBe(false);
    expect(val13.errors.some((e) => e.includes('801-01-002'))).toBe(true);

    // Bug 7, 8, 9d en PL.xml / XF.xml / XC.xml
    const foreignTp: ThirdPartyRecord = {
      id: 'tp_aws',
      companyId: companyAmp.id,
      rfc: 'XEXX010101000',
      nombre: 'AWS EMEA SARL',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-001',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '05',
      tipoOperacionDiot: '85',
      tasaIvaDefault: 0,
      idFiscal: 'LU-998877',
      estatus69B: 'LIMPIO',
      updatedAt: '2026-06-01T00:00:00Z'
    };
    const pols: Poliza[] = [
      {
        id: 'pol_p12',
        companyId: companyAmp.id,
        tipo: 'DIARIO',
        folio: 1,
        fecha: '2026-12-15',
        ejercicio: 2026,
        periodo: 12,
        concepto: 'Póliza P12 con GASTO_SIN_CFDI y pago explícito 01',
        cfdiUuid: 'NOCFDI-20261215-XY1',
        origin: 'MANUAL',
        totalCargos: 1_000,
        totalAbonos: 1_000,
        isBalanced: true,
        createdAt: '2026-12-15',
        movements: [
          {
            id: 'm1', polizaId: 'pol_p12', accountId: 'acc_601', accountCode: '601-01-001',
            accountName: 'Gastos', referencia: 'NOCFDI', concepto: 'Taxi sin CFDI',
            cargo: 1_000, abono: 0, cfdiUuid: 'NOCFDI-20261215-XY1', rfcContraparte: 'XAXX010101000'
          },
          {
            id: 'm2', polizaId: 'pol_p12', accountId: 'acc_102', accountCode: '102-01-001',
            accountName: 'BBVA', referencia: 'CHQ-1', concepto: 'Pago cheque en texto pero metodo 01',
            cargo: 0, abono: 1_000, cfdiUuid: null, paymentMethodSat: '01'
          }
        ]
      },
      {
        id: 'pol_p13',
        companyId: companyAmp.id,
        tipo: 'DIARIO',
        folio: 1,
        fecha: '2026-12-31',
        ejercicio: 2026,
        periodo: 13,
        concepto: 'Ajuste P13 AWS EMEA SARL y transferencia sin CtaOri válida',
        cfdiUuid: 'EXT-AWS-99',
        origin: 'MANUAL',
        totalCargos: 2_000,
        totalAbonos: 2_000,
        isBalanced: true,
        createdAt: '2026-12-31',
        movements: [
          {
            id: 'm3', polizaId: 'pol_p13', accountId: 'acc_601', accountCode: '601-01-001',
            accountName: 'Gastos', referencia: 'EXT-AWS-99', concepto: 'AWS EMEA SARL',
            cargo: 2_000, abono: 0, cfdiUuid: 'EXT-AWS-99', rfcContraparte: 'XEXX010101000',
            cfdiMoneda: 'USD', cfdiTipoCambio: 20, cfdiTotal: 100
          },
          {
            id: 'm4', polizaId: 'pol_p13', accountId: 'acc_102', accountCode: '102-01-001',
            accountName: 'BBVA', referencia: 'SPEI-1', concepto: 'Transferencia sin accountOri',
            cargo: 0, abono: 2_000, cfdiUuid: null, paymentMethodSat: '03',
            bankCodeDest: '12', accountDest: '014180000011223344'
          }
        ]
      }
    ];

    const pl = buildSatAnexo24Xml(companyAmp, 2026, 12, 'polizas', tb, pols, {
      tipoSolicitud: 'AF',
      numOrden: 'ABC1234567/01',
      thirdParties: [foreignTp]
    });
    // Bug 8: NumUnIdenPol único entre P12 y P13
    expect(pl.xml).toContain('NumUnIdenPol="DIARIO-1"');
    expect(pl.xml).toContain('NumUnIdenPol="DIARIO-1-P13"');
    // Bug 9d: NOCFDI nunca emite CompExt; EXT usa thirdParty.idFiscal
    expect(pl.xml).not.toContain('NOCFDI-20261215-XY1');
    expect(pl.xml).toContain('<PLZ:CompExt NumFactExt="EXT-AWS-99" TaxID="LU-998877"');
    // Bug 7: paymentMethodSat '01' gana sobre hint 'cheque'; sin accountOri ni c_Banco de 3 dígitos omite Transferencia
    expect(pl.xml).toContain('<PLZ:OtrMetodoPago MetPagoPol="01"');
    expect(pl.xml).not.toContain('<PLZ:Cheque ');
    expect(pl.xml).not.toContain('<PLZ:Transferencia ');
    expect(pl.xml).not.toContain('CtaOri="102-01-001"');

    const xf = buildSatAnexo24Xml(companyAmp, 2026, 12, 'xf', tb, pols, {
      tipoSolicitud: 'AF',
      numOrden: 'ABC1234567/01',
      thirdParties: [foreignTp]
    });
    expect(xf.xml).toContain('NumUnIdenPol="DIARIO-1-P13"');
    expect(xf.xml).not.toContain('NOCFDI-20261215-XY1');
    expect(xf.xml).toContain('<RepAux:ComprExt NumFactExt="EXT-AWS-99" TaxID="LU-998877"');
  });

  test('Bug 10: Rutas /sat-xml aceptan alias xf y xc cargando pólizas y cfdiLookup', async () => {
    initDatabase();
    const company = createCompanyRecord({
      name: 'Alias XF XC S.A.',
      rfc: 'AXF260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    try {
      const accs = getAccounts(company.id);
      const acc601 = accs.find((a) => a.code === '601-01-001')!;
      const acc102 = accs.find((a) => a.code === '102-01-001')!;
      const uuid = '99998888-7777-4666-8555-444433332222';
      insertParsedCfdiRecord(company, {
        uuid, fecha: '2026-06-10', tipoComprobante: 'I',
        serie: 'A', folio: '10', emisorRfc: 'PRO990101AA1', emisorNombre: 'Proveedor Test',
        receptorRfc: company.rfc, receptorNombre: company.name, conceptoPrincipal: 'Servicio',
        claveProdServ: '80101500', moneda: 'MXN', tipoCambio: 1, subtotal: 1_000, descuento: 0,
        ivaTrasladado: 160, isrRetenido: 0, ivaRetenido: 0, total: 1_160, metodoPago: 'PUE',
        formaPago: '03', usoCfdi: 'G03', xmlRaw: '<cfdi:Comprobante/>'
      });
      upsertThirdPartyRecord(company.id, {
        rfc: 'PRO990101AA1', nombre: 'Proveedor Test', rol: 'PROVEEDOR',
        cuentaOperacionCode: acc601.code, cuentaContrapartidaCode: '201-01-001',
        tipoTerceroDiot: '04', tipoOperacionDiot: '85', tasaIvaDefault: 16, estatus69B: 'LIMPIO'
      });
      const createdPol = createPolizaTransaction({
        companyId: company.id, ejercicio: 2026, periodo: 6, tipo: 'EGRESO', fecha: '2026-06-10',
        concepto: 'Pago servicio', cfdiUuid: uuid, origin: 'MANUAL',
        movements: [
          { accountId: acc601.id, referencia: 'F10', concepto: 'Gasto', cargo: 1_160, abono: 0, cfdiUuid: uuid },
          { accountId: acc102.id, referencia: 'F10', concepto: 'Banco', cargo: 0, abono: 1_160 }
        ]
      });

      const app = new Hono();
      app.route('/api', reportsRoutes);
      const resXf = await app.request(`/api/sat-xml?companyId=${company.id}&type=xf&year=2026&period=6`);
      expect(resXf.status).toBe(200);
      const jsonXf = (await resXf.json()) as { filename: string; xml: string };
      expect(jsonXf.filename).toContain('XF.xml');
      expect(jsonXf.xml).toContain(`UUID_CFDI="${uuid}"`);

      const resXc = await app.request(`/api/sat-xml?companyId=${company.id}&type=xc&year=2026&period=6`);
      expect(resXc.status).toBe(200);
      const jsonXc = (await resXc.json()) as { filename: string; xml: string };
      expect(jsonXc.filename).toContain('XC.xml');
      expect(jsonXc.xml).toContain(`NumUnIdenPol="EGRESO-${createdPol.folio}"`);
    } finally {
      deleteCompanyRecord(company.id);
    }
  });

  test('Bug 11: Amarre 3-Vías acota cancelados al periodo/pólizas activas, excluye 601-01-006 y abonos 151-157, incluye 801-01-002 y lee relatedDocs en NC', () => {
    const company = makeCompany({ regimenFiscal: '626' });
    const ppdInv = makeCfdi({
      id: 'inv_ppd',
      uuid: '12340000-0000-4000-8000-000000000001',
      direction: 'RECIBIDO',
      metodoPago: 'PPD',
      subtotal: 10_000,
      ivaTrasladado: 1_600,
      total: 11_600,
      polizaId: 'pol_ppd'
    });
    // NC Tipo E sin uuidRelacionado pero con relatedDocs apuntando a inv_ppd no pagada -> no debe restar en flujo
    const ncViaRelatedDocs = makeCfdi({
      id: 'nc_rel',
      uuid: '12340000-0000-4000-8000-000000000002',
      tipoComprobante: 'E',
      direction: 'RECIBIDO',
      metodoPago: 'PUE',
      uuidRelacionado: null,
      relatedDocs: [{ idDocumento: ppdInv.uuid, numParcialidad: 1, impSaldoAnt: 11_600, impPagado: 2_000, impSaldoInsoluto: 9_600 }],
      subtotal: 2_000,
      ivaTrasladado: 320,
      total: 2_320,
      polizaId: 'pol_nc'
    });
    const noDedPue = makeCfdi({
      id: 'gasto_801',
      uuid: '12340000-0000-4000-8000-000000000003',
      direction: 'RECIBIDO',
      metodoPago: 'PUE',
      subtotal: 3_000,
      ivaTrasladado: 480,
      total: 3_480,
      polizaId: 'pol_801'
    });
    // Cancelado de otro mes (enero) cuya póliza NO está en periodo 6 -> no debe alertarse en periodo 6
    const cancelledJan = makeCfdi({
      id: 'canc_jan',
      uuid: '99990000-0000-4000-8000-000000000099',
      fecha: '2026-01-10',
      statusSat: 'CANCELADO',
      polizaId: 'pol_jan'
    });

    const tb = makeSeedTb(company.id).map((a) => {
      if (a.code === '801-01-002') return { ...a, periodCharges: 3_000, finalBalance: 3_000 };
      if (a.code === '601-01-006') return { ...a, periodCharges: 1_500, finalBalance: 1_500 }; // depreciación: excluir
      if (a.code === '154-01-001') return { ...a, periodCharges: 0, periodCredits: 40_000 };    // baja activo: excluir abono
      if (a.code === '118-01-001') return { ...a, periodCharges: 480, finalBalance: 480 };
      return a;
    });

    const polizas: Poliza[] = [
      {
        id: 'pol_801', companyId: company.id, tipo: 'EGRESO', folio: 1, fecha: '2026-06-15',
        ejercicio: 2026, periodo: 6, concepto: 'Gasto no deducible', cfdiUuid: noDedPue.uuid,
        origin: 'ADD_AUTO', totalCargos: 3_480, totalAbonos: 3_480, isBalanced: true, createdAt: '2026-06-15',
        movements: []
      }
    ];

    expect(detectCancelledCfdisWithLivePoliza([cancelledJan], polizas, 2026, 6)).toHaveLength(0);

    const tie = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis: [ppdInv, ncViaRelatedDocs, noDedPue, cancelledJan],
      polizas,
      trialBalance: tb
    });

    expect(tie.cancelledWithLivePoliza).toHaveLength(0);
    expect(tie.satAdd.gastosNetos).toBe(3_000);       // NC ligada a PPD vía relatedDocs excluida
    expect(tie.contabilidad.gastos501_601).toBe(3_000); // 801-01-002 incluido; 601-01-006 y abono 154 excluidos
    expect(tie.deltas.deltaGastos).toBe(0);
    expect(tie.deltas.deltaIvaAcreditable).toBe(0);
    expect(tie.status).toBe('VERDE');
  });
});
