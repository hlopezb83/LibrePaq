import './setup-test-db';
import { describe, expect, test } from 'bun:test';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { buildDiot54BatchLine, resolveDiotDocAmounts } from '../src/shared/engine/diot-txt';
import { computeNonCreditableCauses } from '../src/shared/engine/diot-non-creditable.helper';
import type { AccountWithBalance, CfdiDocument, Company, ThirdPartyRecord } from '../src/shared/types';

const company: Company = {
  id: 'comp_r18_o2', rfc: 'R18260101AA1', name: 'Empresa R18 O2', regimenFiscal: '601', codigoPostal: '06700',
  maskFormat: 'XXX-XX-XXX', currentYear: 2026, currentPeriod: 6, createdAt: '2026-01-01T00:00:00Z'
};

const tb = (): AccountWithBalance[] =>
  BASE_COMPANY_ACCOUNTS.map((a) => ({
    ...a, id: `acc_${a.code}`, companyId: company.id, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0
  }));

function cfdi(o: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'c1', companyId: company.id, uuid: 'AAAA1111-1111-4111-8111-111111111111', fecha: '2026-06-15',
    tipoComprobante: 'I', direction: 'RECIBIDO', serie: 'A', folio: '1', emisorRfc: 'PRO010101AA1',
    emisorNombre: 'Proveedor SA', receptorRfc: company.rfc, receptorNombre: company.name,
    conceptoPrincipal: 'Servicios', claveProdServ: '81112100', moneda: 'MXN', tipoCambio: 1, subtotal: 1000,
    descuento: 0, ivaTrasladado: 160, isrRetenido: 0, ivaRetenido: 0, total: 1160, metodoPago: 'PUE',
    formaPago: '03', usoCfdi: 'G03', statusSat: 'VIGENTE', polizaId: 'p1', xmlRaw: '', ...o
  };
}

const run = (cfdis: CfdiDocument[], extra: Partial<Parameters<typeof computeDiotReportData>[0]> = {}) =>
  computeDiotReportData({
    company, ejercicio: 2026, periodo: 6, cfdis, polizaIdsInPeriod: new Set(['p1', 'p2', 'p3']), trialBalance: tb(), ...extra
  });

describe('Ronda 18 Ola 2 — DIOT 54 campos, Art. 5 LIVA y 69-B', () => {
  test('CR-02: buildDiot54BatchLine emite [prorrata, noRequisitos, exento, noObjeto] en orden SAT para los 5 bloques', () => {
    const norte = buildDiot54BatchLine({
      rfc: 'PRO010101AA1', nombre: 'Norte', tipoTercero: '04', tipoOperacion: '85', regionFronteriza: 'NORTE',
      actosPagados16: 1000, ivaAcreditable16: 0, ivaRetenido: 0,
      ivaNoAcreditable8Prorrata: 11, ivaNoAcreditable8NoRequisitos: 12, ivaNoAcreditable8Exento: 13, ivaNoAcreditable8NoObjeto: 14,
      ivaNoAcreditable16Prorrata: 21, ivaNoAcreditable16NoRequisitos: 22, ivaNoAcreditable16Exento: 23, ivaNoAcreditable16NoObjeto: 24,
      ivaNoAcreditableImportacionesTangiblesProrrata: 31, ivaNoAcreditableImportacionesTangiblesNoRequisitos: 32,
      ivaNoAcreditableImportacionesTangiblesExento: 33, ivaNoAcreditableImportacionesTangiblesNoObjeto: 34,
      ivaNoAcreditableImportacionesIntangiblesProrrata: 41, ivaNoAcreditableImportacionesIntangiblesNoRequisitos: 42,
      ivaNoAcreditableImportacionesIntangiblesExento: 43, ivaNoAcreditableImportacionesIntangiblesNoObjeto: 44
    }).split('|');
    expect(norte).toHaveLength(54);
    expect(norte.slice(27, 31)).toEqual(['11', '12', '13', '14']); // RFN 8% cols 27..30
    expect(norte.slice(35, 39)).toEqual(['21', '22', '23', '24']); // 16% cols 35..38
    expect(norte.slice(39, 43)).toEqual(['31', '32', '33', '34']); // Imp. Tangibles cols 39..42
    expect(norte.slice(43, 47)).toEqual(['41', '42', '43', '44']); // Imp. Intangibles cols 43..46

    const sur = buildDiot54BatchLine({
      rfc: 'SUR010101AA1', nombre: 'Sur', tipoTercero: '04', tipoOperacion: '85', regionFronteriza: 'SUR',
      actosPagados16: 0, ivaAcreditable16: 0, ivaRetenido: 0,
      ivaNoAcreditable8Prorrata: 51, ivaNoAcreditable8NoRequisitos: 52, ivaNoAcreditable8Exento: 53, ivaNoAcreditable8NoObjeto: 54
    }).split('|');
    expect(sur.slice(31, 35)).toEqual(['51', '52', '53', '54']); // RFS 8% cols 31..34
  });

  test('CR-02: computeNonCreditableCauses y resolveDiotDocAmounts separan prorrata, noRequisitos, exento y noObjeto', () => {
    expect(computeNonCreditableCauses(160, 50, 0.75, 'MIXTO')).toEqual({
      acreditable: 60, prorrata: 20, noRequisitos: 80, exento: 0, noObjeto: 0
    });
    expect(computeNonCreditableCauses(160, 100, 0.5, 'EXENTO')).toEqual({
      acreditable: 0, prorrata: 0, noRequisitos: 0, exento: 160, noObjeto: 0
    });

    const exentoDoc = cfdi({ art5IvaClassification: 'EXENTO' } as Partial<CfdiDocument>);
    const amtEx = resolveDiotDocAmounts(exentoDoc, undefined, { prorationFactor: 0.5 });
    expect(amtEx.iva16Mxn).toBe(0);
    expect(amtEx.ivaNoAcreditable16Exento).toBe(160);
    expect(amtEx.ivaNoAcreditable16).toBe(0);

    const noObjDoc = cfdi({
      taxBreakdown: { base16: 1000, iva16: 160, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0, objetoImp: '01' }
    });
    const amtNoObj = resolveDiotDocAmounts(noObjDoc);
    expect(amtNoObj.iva16Mxn).toBe(0);
    expect(amtNoObj.ivaNoAcreditable16NoObjeto).toBe(160);
  });

  test('AL-03: REP (P) y NC (E) heredan GRAVADO/EXENTO de su factura PPD vía cfdiByUuid', () => {
    const ppdGravado = cfdi({
      id: 'ppd_g', uuid: 'PPD-G-1', metodoPago: 'PPD', fecha: '2026-05-01', polizaId: 'p2',
      art5IvaClassification: 'GRAVADO'
    } as Partial<CfdiDocument>);
    const repGravado = cfdi({
      id: 'rep_g', uuid: 'REP-G-1', tipoComprobante: 'P', metodoPago: 'PPD', polizaId: 'p1', fechaPago: '2026-06-10',
      subtotal: 1000, ivaTrasladado: 160, total: 1160,
      taxBreakdown: { base16: 1000, iva16: 160, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 },
      relatedDocs: [{ idDocumento: 'PPD-G-1', numParcialidad: 1, impSaldoAnt: 1160, impPagado: 1160, impSaldoInsoluto: 0 }]
    });
    const diotG = run([ppdGravado, repGravado], { prorationFactor: 0.5 });
    const colsG = diotG.rows[0]!.batchLine.split('|');
    expect(colsG[21]).toBe('160'); // GRAVADO heredado: íntegro en C22 aunque prorationFactor = 0.5
    expect(colsG[22]).toBe('');
    expect(colsG[35]).toBe('');

    const ppdExento = cfdi({
      id: 'ppd_e', uuid: 'PPD-E-1', metodoPago: 'PPD', fecha: '2026-05-01', polizaId: 'p2',
      art5IvaClassification: 'EXENTO'
    } as Partial<CfdiDocument>);
    const repExento = cfdi({
      id: 'rep_e', uuid: 'REP-E-1', tipoComprobante: 'P', metodoPago: 'PPD', polizaId: 'p1', fechaPago: '2026-06-10',
      subtotal: 1000, ivaTrasladado: 160, total: 1160,
      taxBreakdown: { base16: 1000, iva16: 160, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 },
      relatedDocs: [{ idDocumento: 'PPD-E-1', numParcialidad: 1, impSaldoAnt: 1160, impPagado: 1160, impSaldoInsoluto: 0 }]
    });
    const ncExento = cfdi({
      id: 'nc_e', uuid: 'NC-E-1', tipoComprobante: 'E', metodoPago: 'PUE', polizaId: 'p3',
      subtotal: 500, ivaTrasladado: 80, total: 580, uuidRelacionado: 'PPD-E-1',
      taxBreakdown: { base16: 500, iva16: 80, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
    });
    const diotE = run([ppdExento, repExento, ncExento], { prorationFactor: 0.5 });
    const colsE = diotE.rows[0]!.batchLine.split('|');
    expect(diotE.rows[0]!.ivaAcreditable16).toBe(0);
    expect(colsE[37]).toBe('80'); // Campo 38 Exento: 160 (REP) - 80 (NC) = 80
  });

  test('CR-06: EFOS 69-B DEFINITIVO emite warning en validationWarnings sin alterar totales DIOT', () => {
    const tpDef: ThirdPartyRecord = {
      id: 'tp_def', companyId: company.id, rfc: 'EFO010101AA1', nombre: 'EFOS Definitivo SA', rol: 'PROVEEDOR',
      tipoTerceroDiot: '04', tipoOperacionDiot: '85', cuentaOperacionCode: '601-01-001',
      cuentaContrapartidaCode: '201-01-001', tasaIvaDefault: 16, estatus69B: 'DEFINITIVO_EFOS', updatedAt: '2026-06-01T00:00:00Z'
    };
    const docDef = cfdi({ id: 'c_efos', uuid: 'UUID-EFOS-1', emisorRfc: 'EFO010101AA1', emisorNombre: 'EFOS Definitivo SA' });
    const diot = run([docDef], { thirdParties: [tpDef] });

    expect(diot.totals.actosPagados16).toBe(1000);
    expect(diot.totals.ivaAcreditable16).toBe(160);
    expect(diot.validationWarnings.some((w) => w.rfc === 'EFO010101AA1' && w.message.includes('DEFINITIVO'))).toBe(true);

    const clean = run([cfdi({ id: 'c_ok', uuid: 'UUID-OK-1' })]);
    expect(clean.validationWarnings).toHaveLength(0);
  });
});
