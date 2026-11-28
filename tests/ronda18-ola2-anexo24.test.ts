import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSatAnexo24Xml } from '../src/shared/sat-anexo24';
import { buildAuxiliarFoliosXml } from '../src/shared/sat-anexo24-folios';
import { buildBankPaymentNode, resolveMovementCounterpart } from '../src/shared/sat-anexo24-payments';
import { buildSatAnexo24Zip, validateAnexo24XmlXsd } from '../src/shared/sat-anexo24-zip';
import { computeContabilidadPillar } from '../src/shared/engine/three-way-tieout-libros';
import { computeSatAddPillar } from '../src/shared/engine/three-way-tieout.helpers';
import { computeThreeWayTieout } from '../src/shared/engine/three-way-tieout.engine';
import type { AccountWithBalance, CfdiDocument, Company, Poliza } from '../src/shared/types';

const COMPANY: Company = {
  id: 'comp-1',
  rfc: 'EMP010101AB1',
  razonSocial: 'Empresa Prueba SA de CV',
  regimenFiscal: '601',
  createdAt: '2026-01-01T00:00:00Z'
} as unknown as Company;

function makeAccount(overrides: Partial<AccountWithBalance>): AccountWithBalance {
  return {
    id: overrides.id ?? overrides.code ?? 'acc-1',
    companyId: 'comp-1',
    code: '102-01-001',
    name: 'Bancos BBVA',
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '102.01',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...overrides
  } as unknown as AccountWithBalance;
}

describe('Ronda 18 Ola 2 — Anexo 24 v1.3 y Amarre 3-Vías', () => {
  test('AL-01: RFC con & (A&B010101AB1) se mantiene sin escapar hasta XML final y no genera &amp;AMP;', () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    const rfcAmp = 'A&B010101AB1';

    const poliza: Poliza = {
      id: 'pol-amp-1',
      companyId: 'comp-1',
      tipo: 'E',
      folio: 1,
      ejercicio: 2026,
      periodo: 1,
      fecha: '2026-01-15',
      concepto: 'Pago a proveedor A&B',
      totalCargos: 1160,
      totalAbonos: 1160,
      status: 'CONTABILIZADA',
      cfdiUuid: uuid,
      movements: [
        {
          id: 'm1',
          polizaId: 'pol-amp-1',
          accountId: 'acc-gasto',
          accountCode: '601-01-001',
          accountName: 'Gastos generales',
          concepto: 'Servicio',
          cargo: 1000,
          abono: 0,
          cfdiUuid: uuid,
          rfcContraparte: rfcAmp
        },
        {
          id: 'm2',
          polizaId: 'pol-amp-1',
          accountId: 'acc-iva',
          accountCode: '118-01-001',
          accountName: 'IVA acreditable pagado',
          concepto: 'IVA 16%',
          cargo: 160,
          abono: 0,
          cfdiUuid: uuid,
          rfcContraparte: rfcAmp
        },
        {
          id: 'm3',
          polizaId: 'pol-amp-1',
          accountId: 'acc-banco',
          accountCode: '102-01-001',
          accountName: 'BBVA',
          concepto: 'SPEI proveedor',
          cargo: 0,
          abono: 1160,
          cfdiUuid: uuid,
          rfcContraparte: rfcAmp,
          paymentMethodSat: '03',
          accountOri: '012345678901234567',
          bankCodeOri: '012',
          accountDest: '002180012345678901',
          bankCodeDest: '002'
        }
      ]
    } as unknown as Poliza;

    const resolved = resolveMovementCounterpart(COMPANY.rfc, poliza, poliza.movements[2]!);
    expect(resolved.thirdPartyRfc).toBe(rfcAmp);

    const paymentNode = buildBankPaymentNode(
      '2026-01-15',
      poliza,
      poliza.movements[2]!,
      resolved.thirdPartyRfc,
      resolved.fxAttrs
    );
    expect(paymentNode).toContain('RFC="A&amp;B010101AB1"');
    expect(paymentNode).not.toContain('&amp;AMP;');

    const plXml = buildSatAnexo24Xml(COMPANY, 2026, 1, 'polizas', [], [poliza], {
      tipoSolicitud: 'AF',
      numOrden: 'ABC1234567/01'
    });
    expect(plXml.xml).toContain('<PLZ:CompNal UUID_CFDI="11111111-1111-4111-8111-111111111111" RFC="A&amp;B010101AB1"');
    expect(plXml.xml).toContain('<PLZ:Transferencia ');
    expect(plXml.xml).not.toContain('&amp;AMP;');

    const xfXml = buildAuxiliarFoliosXml(COMPANY, 2026, 1, [poliza], {
      tipoSolicitud: 'AF',
      numOrden: 'ABC1234567/01'
    });
    expect(xfXml.xml).toContain('<RepAux:ComprNal UUID_CFDI="11111111-1111-4111-8111-111111111111" MontoTotal="1000.00" RFC="A&amp;B010101AB1"');
    expect(xfXml.xml).not.toContain('&amp;AMP;');
  });

  test('AL-02: INVALID_ROOT_COD_AGRUP rechaza 700 y 900 en CT.xml; descarga mensual genera 2 .zip oficiales (CT y BN)', () => {
    for (const badRoot of ['700', '900']) {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<catalogocuentas:Catalogo Version="1.3" RFC="${COMPANY.rfc}" Mes="01" Anio="2026">
  <catalogocuentas:Ctas CodAgrup="${badRoot}" NumCta="${badRoot}-00-000" Desc="Rubro" Nivel="1" Natur="D"/>
</catalogocuentas:Catalogo>`;
      const val = validateAnexo24XmlXsd('catalogo', xml);
      expect(val.isValid).toBe(false);
      expect(val.errors.some((e) => e.includes(`"${badRoot}"`))).toBe(true);
    }

    const ctXml = buildSatAnexo24Xml(COMPANY, 2026, 1, 'catalogo', [
      makeAccount({ code: '102-01-001', name: 'BBVA', satGroupCode: '102.01', level: 3 })
    ]);
    const bnXml = buildSatAnexo24Xml(COMPANY, 2026, 1, 'balanza', [
      makeAccount({ code: '102-01-001', name: 'BBVA', satGroupCode: '102.01', level: 3, finalBalance: 100 })
    ]);
    const ctZip = buildSatAnexo24Zip({ company: COMPANY, year: 2026, period: 1, type: 'catalogo', xmlResult: ctXml });
    const bnZip = buildSatAnexo24Zip({ company: COMPANY, year: 2026, period: 1, type: 'balanza', xmlResult: bnXml });

    expect(ctZip.zipFilename).toBe('EMP010101AB1202601CT.zip');
    expect(bnZip.zipFilename).toBe('EMP010101AB1202601BN.zip');

    const tabSource = readFileSync(join(process.cwd(), 'src/views/reportes/Anexo24Tab.tsx'), 'utf8');
    expect(tabSource).not.toContain('buildSatAnexo24CombinedMonthlyZip');
    expect(tabSource).toContain("type: 'catalogo'");
    expect(tabSource).toContain("type: 'balanza'");
  });

  test('CR-06: computeContabilidadPillar excluye abonos a 118 por 601-01-012 (Art. 5 LIVA) de la reversión mensual', () => {
    const trialBalance: AccountWithBalance[] = [
      // Durante el mes se cargaron $1,000 a 118; en la provisión mensual se abonaron $800 (neteo) + $200 (Art. 5 LIVA)
      makeAccount({
        id: 'a-118',
        code: '118-01-001',
        name: 'IVA acreditable pagado',
        satGroupCode: '118.01',
        periodCharges: 1000,
        periodCredits: 1000,
        finalBalance: 0
      }),
      makeAccount({
        id: 'a-601-12',
        code: '601-01-012',
        name: 'IVA No Acreditable Art. 5 LIVA',
        satGroupCode: '601.84',
        periodCharges: 200,
        periodCredits: 0,
        finalBalance: 200
      })
    ];

    const provPoliza: Poliza = {
      id: 'pol-iva-m1',
      companyId: 'comp-1',
      tipo: 'D',
      folio: 99,
      ejercicio: 2026,
      periodo: 1,
      fecha: '2026-01-31',
      concepto: 'Provisión mensual IVA',
      origin: 'FISCAL_PROVISION',
      totalCargos: 1000,
      totalAbonos: 1000,
      status: 'CONTABILIZADA',
      movements: [
        { id: 'pm1', polizaId: 'pol-iva-m1', accountId: 'a-213', accountCode: '213-01-001', accountName: 'IVA por pagar', cargo: 800, abono: 0, referencia: 'IVA-M1' },
        { id: 'pm2', polizaId: 'pol-iva-m1', accountId: 'a-118', accountCode: '118-01-001', accountName: 'IVA acreditable', cargo: 0, abono: 800, referencia: 'IVA-M1' },
        { id: 'pm3', polizaId: 'pol-iva-m1', accountId: 'a-601-12', accountCode: '601-01-012', accountName: 'IVA No Acreditable Art. 5 LIVA', cargo: 200, abono: 0, referencia: 'IVA-M1' },
        { id: 'pm4', polizaId: 'pol-iva-m1', accountId: 'a-118', accountCode: '118-01-001', accountName: 'IVA acreditable', cargo: 0, abono: 200, referencia: 'IVA-M1' }
      ]
    } as unknown as Poliza;

    const libros = computeContabilidadPillar({
      trialBalance,
      polizas: [provPoliza],
      cfdis: [],
      ejercicio: 2026,
      periodo: 1
    });
    expect(libros.iva118Cents).toBe(80000);
  });

  test('ME-02a: computeSatAddPillar divide uuidRelacionado con múltiples UUIDs en REP (P)', () => {
    const ppd1 = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
    const ppd2 = 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB';

    const cfdis: CfdiDocument[] = [
      {
        id: 'c-ppd1',
        companyId: 'comp-1',
        uuid: ppd1,
        direction: 'RECIBIDO',
        tipoComprobante: 'I',
        metodoPago: 'PPD',
        fecha: '2026-01-05',
        emisorRfc: 'PROV010101AA1',
        receptorRfc: COMPANY.rfc,
        subtotal: 1000,
        ivaTrasladado: 160,
        total: 1160,
        moneda: 'MXN',
        tipoCambio: 1,
        statusSat: 'VIGENTE'
      } as CfdiDocument,
      {
        id: 'c-rep',
        companyId: 'comp-1',
        uuid: 'CCCCCCCC-CCCC-4CCC-8CCC-CCCCCCCCCCCC',
        direction: 'RECIBIDO',
        tipoComprobante: 'P',
        metodoPago: 'PUE',
        fecha: '2026-01-20',
        fechaPago: '2026-01-20',
        emisorRfc: 'PROV010101AA1',
        receptorRfc: COMPANY.rfc,
        subtotal: 1000,
        ivaTrasladado: 160,
        total: 1160,
        moneda: 'MXN',
        tipoCambio: 1,
        uuidRelacionado: `${ppd1}, ${ppd2}`,
        statusSat: 'VIGENTE'
      } as CfdiDocument,
      {
        id: 'c-nc',
        companyId: 'comp-1',
        uuid: 'DDDDDDDD-DDDD-4DDD-8DDD-DDDDDDDDDDDD',
        direction: 'RECIBIDO',
        tipoComprobante: 'E',
        metodoPago: 'PUE',
        fecha: '2026-01-25',
        emisorRfc: 'PROV010101AA1',
        receptorRfc: COMPANY.rfc,
        subtotal: 100,
        ivaTrasladado: 16,
        total: 116,
        moneda: 'MXN',
        tipoCambio: 1,
        uuidRelacionado: ppd1,
        statusSat: 'VIGENTE'
      } as CfdiDocument
    ];

    const sat = computeSatAddPillar(cfdis, 2026, 1, COMPANY);
    // REP ($160 IVA) - NC ($16 IVA) = $144 IVA acreditable (antes del fix la NC se ignoraba porque ppd1 no estaba en paidUuidsUpToPeriod)
    expect(sat.ivaAcredCents).toBe(14400);
  });

  test('ME-02b: computeThreeWayTieout emite causa HIGH EFOS_69B_DEFINITIVO_CON_POLIZA sin alterar totales', () => {
    const cfdiUuid = 'EEEEEEEE-EEEE-4EEE-8EEE-EEEEEEEEEEEE';
    const baseCfdi: CfdiDocument = {
      id: 'c-efos',
      companyId: 'comp-1',
      uuid: cfdiUuid,
      direction: 'RECIBIDO',
      tipoComprobante: 'I',
      metodoPago: 'PUE',
      fecha: '2026-01-10',
      emisorRfc: 'EFOS010101XX1',
      receptorRfc: COMPANY.rfc,
      subtotal: 1000,
      ivaTrasladado: 160,
      total: 1160,
      moneda: 'MXN',
      tipoCambio: 1,
      polizaId: 'pol-efos',
      statusSat: 'VIGENTE'
    } as CfdiDocument;

    const poliza: Poliza = {
      id: 'pol-efos',
      companyId: 'comp-1',
      tipo: 'E',
      folio: 5,
      ejercicio: 2026,
      periodo: 1,
      fecha: '2026-01-10',
      concepto: 'Gasto con proveedor',
      totalCargos: 1160,
      totalAbonos: 1160,
      status: 'CONTABILIZADA',
      cfdiUuid,
      movements: [
        { id: 'e1', polizaId: 'pol-efos', accountId: 'a601', accountCode: '601-01-001', accountName: 'Gastos', cargo: 1000, abono: 0, cfdiUuid },
        { id: 'e2', polizaId: 'pol-efos', accountId: 'a118', accountCode: '118-01-001', accountName: 'IVA', cargo: 160, abono: 0, cfdiUuid },
        { id: 'e3', polizaId: 'pol-efos', accountId: 'a102', accountCode: '102-01-001', accountName: 'Bancos', cargo: 0, abono: 1160, cfdiUuid }
      ]
    } as unknown as Poliza;

    const trialBalance: AccountWithBalance[] = [
      makeAccount({ id: 'a601', code: '601-01-001', name: 'Gastos', satGroupCode: '601.01', periodCharges: 1000, periodCredits: 0, finalBalance: 1000 }),
      makeAccount({ id: 'a118', code: '118-01-001', name: 'IVA', satGroupCode: '118.01', periodCharges: 160, periodCredits: 0, finalBalance: 160 }),
      makeAccount({ id: 'a102', code: '102-01-001', name: 'Bancos', satGroupCode: '102.01', periodCharges: 0, periodCredits: 1160, finalBalance: -1160 })
    ];

    const cleanTieout = computeThreeWayTieout({
      company: COMPANY,
      ejercicio: 2026,
      periodo: 1,
      cfdis: [baseCfdi],
      polizas: [poliza],
      trialBalance
    });
    expect(cleanTieout.status).toBe('VERDE');

    const efosTieout = computeThreeWayTieout({
      company: COMPANY,
      ejercicio: 2026,
      periodo: 1,
      cfdis: [{ ...baseCfdi, validacionEfos: 'DEFINITIVO' }],
      polizas: [poliza],
      trialBalance
    });

    const efosCause = efosTieout.causes.find((c) => c.code === 'EFOS_69B_DEFINITIVO_CON_POLIZA');
    expect(efosCause).toBeDefined();
    expect(efosCause?.severity).toBe('HIGH');
    expect(efosTieout.status).toBe('ROJO');
    // Totales intactos
    expect(efosTieout.satAdd).toEqual(cleanTieout.satAdd);
    expect(efosTieout.contabilidad).toEqual(cleanTieout.contabilidad);
    expect(efosTieout.deltas).toEqual(cleanTieout.deltas);
  });
});
