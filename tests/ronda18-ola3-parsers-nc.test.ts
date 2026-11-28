import { describe, expect, test } from 'bun:test';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';
import { buildSatSolicitaDescargaSoapXml } from '../supabase/functions/sat-soap-sync/crypto-helpers';
import { buildCreditNoteEgresoMovements, buildPaymentRepMovements, buildStandardIngresoMovements } from '../src/shared/engine/auto-poliza-rules';
import { computeCxcCxpAging } from '../src/shared/engine/cxc-cxp.engine';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import type { Account, CfdiDocument, Company } from '../src/shared/types';
import { generateKeyPairSync } from 'node:crypto';

const COMPANY: Company = {
  id: 'cmp-r18',
  name: 'Empresa R18 SA de CV',
  rfc: 'ER9200101AA1',
  regimenFiscal: '626',
  codigoPostal: '06000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z'
};

const ACCOUNTS: Account[] = [
  ...BASE_COMPANY_ACCOUNTS.map((a, i) => ({ ...a, id: `acc-seed-${i}`, companyId: COMPANY.id })),
  { id: 'acc-216-02-001', companyId: COMPANY.id, code: '216-02-001', name: 'ISR Retenido Pendiente de Pago', type: 'PASIVO', nature: 'ACREEDORA', parentCode: '216-00-000', level: 3, isAffectable: true, satGroupCode: '216.02', currency: 'MXN', initialBalance: 0 },
  { id: 'acc-216-02-002', companyId: COMPANY.id, code: '216-02-002', name: 'IVA Retenido Pendiente de Pago', type: 'PASIVO', nature: 'ACREEDORA', parentCode: '216-00-000', level: 3, isAffectable: true, satGroupCode: '216.02', currency: 'MXN', initialBalance: 0 }
];

function makeCfdi(overrides: Partial<CfdiDocument>): CfdiDocument {
  return {
    id: overrides.id ?? 'cfdi-1',
    companyId: COMPANY.id,
    uuid: overrides.uuid ?? '11111111-1111-4111-8111-111111111111',
    fecha: '2026-10-15',
    tipoComprobante: 'I',
    direction: 'EMITIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: COMPANY.rfc,
    emisorNombre: COMPANY.name,
    receptorRfc: 'CLI010101AA1',
    receptorNombre: 'Cliente Demo',
    conceptoPrincipal: 'Servicios',
    claveProdServ: '80101500',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

describe('Ronda 18 Ola 3 — Parsers Parity, TipoCambio, NC/REP FX, Cancelled PPD & Rate Split', () => {
  test('1. [AL-07] cfdi-full-parser parity (multi-Pago distinctRates, isSyntheticFallback, uuidsRelacionados) & IEPS-only concept in mixed CFDI', () => {
    const multiPagoSameCurXml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-20T12:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Receptor" UsoCFDI="CP01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Pago FechaPago="2026-10-10T10:00:00" FormaDePagoP="03" MonedaP="USD" TipoCambioP="20.00" Monto="100.00">
        <pago20:DoctoRelacionado IdDocumento="DOC-USD-1" MonedaDR="USD" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="100.00" ImpPagado="100.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02"/>
      </pago20:Pago>
      <pago20:Pago FechaPago="2026-10-15T10:00:00" FormaDePagoP="03" MonedaP="USD" TipoCambioP="21.00" Monto="100.00">
        <pago20:DoctoRelacionado IdDocumento="DOC-USD-2" MonedaDR="USD" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="100.00" ImpPagado="100.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02"/>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital UUID="REP-MULTI-RATE-1" FechaTimbrado="2026-10-20T12:01:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const pXml = parseCfdiXmlString(multiPagoSameCurXml);
    const pFull = parseCfdiFull(multiPagoSameCurXml)!;
    expect(pFull.moneda).toBe('MXN');
    expect(pFull.total).toBe(4100);
    expect(pFull.total).toBe(pXml.total);
    expect(pFull.uuidsRelacionados).toEqual(['DOC-USD-1', 'DOC-USD-2']);
    expect(pFull.taxBreakdown?.isSyntheticFallback).toBe(true);
    expect(pXml.taxBreakdown?.isSyntheticFallback).toBe(true);

    const mixedIepsXml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-12T10:00:00" TipoDeComprobante="I" SubTotal="1400.00" Total="1666.00" Moneda="MXN" MetodoPago="PUE">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Receptor" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="50111500" Cantidad="1" ClaveUnidad="H87" Descripcion="Gravado 16" ValorUnitario="1000.00" Importe="1000.00" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160.00"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
    <cfdi:Concepto ClaveProdServ="50202200" Cantidad="1" ClaveUnidad="H87" Descripcion="Solo IEPS" ValorUnitario="400.00" Importe="400.00" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="400.00" Impuesto="003" TipoFactor="Tasa" TasaOCuota="0.265000" Importe="106.00"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="266.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160.00"/>
      <cfdi:Traslado Base="400.00" Impuesto="003" TipoFactor="Tasa" TasaOCuota="0.265000" Importe="106.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="MIXED-IEPS-ONLY-1" FechaTimbrado="2026-10-12T10:01:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;

    const mXml = parseCfdiXmlString(mixedIepsXml);
    const mFull = parseCfdiFull(mixedIepsXml)!;
    expect(mXml.taxBreakdown?.baseExento).toBe(400);
    expect(mFull.taxBreakdown?.baseExento).toBe(400);
    expect(mXml.taxBreakdown?.ieps).toBe(106);
  });

  test('2. [AL-07] baseNoObjeto (01/04) vs baseExento (03/Exento) and invalid/missing TipoCambio flag on foreign currency', () => {
    const noObjAndBadTcXml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-12T10:00:00" TipoDeComprobante="I" SubTotal="700.00" Total="700.00" Moneda="USD" MetodoPago="PUE">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Receptor" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="85121600" Cantidad="1" ClaveUnidad="E48" Descripcion="No objeto 01" ValorUnitario="200.00" Importe="200.00" ObjetoImp="01"/>
    <cfdi:Concepto ClaveProdServ="85121600" Cantidad="1" ClaveUnidad="E48" Descripcion="No obligado 04" ValorUnitario="300.00" Importe="300.00" ObjetoImp="04"/>
    <cfdi:Concepto ClaveProdServ="85121600" Cantidad="1" ClaveUnidad="E48" Descripcion="Exento 03" ValorUnitario="200.00" Importe="200.00" ObjetoImp="03"/>
  </cfdi:Conceptos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="NO-OBJ-TC-BAD-1" FechaTimbrado="2026-10-12T10:01:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;

    const pXml = parseCfdiXmlString(noObjAndBadTcXml);
    const pFull = parseCfdiFull(noObjAndBadTcXml)!;
    expect((pXml.taxBreakdown as { baseNoObjeto?: number })?.baseNoObjeto).toBe(200);
    expect(pXml.taxBreakdown?.baseExento).toBe(500);
    expect(pFull.taxBreakdown?.baseNoObjeto).toBe(200);
    expect(pFull.taxBreakdown?.baseExento).toBe(500);
    expect(pXml.tipoCambioInvalido).toBe(true);
    expect(pFull.tipoCambioInvalido).toBe(true);

    const validMxn = parseCfdiXmlString(noObjAndBadTcXml.replace('Moneda="USD"', 'Moneda="MXN"'));
    expect(validMxn.tipoCambioInvalido).toBeUndefined();
  });

  test('3. [AL-08] crypto-helpers buildSatSolicitaDescargaSoapXml supports EstadoComprobante=Todos for EMITIDOS', () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 1024,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' }
    });
    const { soapXml: emitidosTodos } = buildSatSolicitaDescargaSoapXml({
      rfcSolicitante: 'ER9200101AA1',
      tipoSolicitud: 'EMITIDOS',
      fechaInicial: '2026-10-01',
      fechaFinal: '2026-10-31',
      estadoComprobante: 'Todos',
      certificateBase64: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A',
      privateKeyPem: privateKey
    });
    expect(emitidosTodos).toContain('EstadoComprobante="Todos"');

    const { soapXml: recibidosFallback } = buildSatSolicitaDescargaSoapXml({
      rfcSolicitante: 'ER9200101AA1',
      tipoSolicitud: 'RECIBIDOS',
      fechaInicial: '2026-10-01',
      fechaFinal: '2026-10-31',
      estadoComprobante: 'Todos',
      certificateBase64: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A',
      privateKeyPem: privateKey
    });
    expect(recibidosFallback).toContain('EstadoComprobante="Vigente"');
  });

  test('4. [AL-11] USD NC over PPD cancels 119-01/209-01 & 216-02 at historicTc; MXN REP weightSum=0 uses payMxnCents and never emits 701/702', () => {
    const ncUsdRec = makeCfdi({
      uuid: 'NC-USD-REC-1',
      tipoComprobante: 'E',
      direction: 'RECIBIDO',
      moneda: 'USD',
      tipoCambio: 18,
      subtotal: 100,
      ivaTrasladado: 16,
      isrRetenido: 10,
      ivaRetenido: 10.67,
      total: 95.33,
      metodoPago: 'PPD',
      formaPago: '99',
      uuidRelacionado: 'PPD-USD-1'
    });
    const resRec = buildCreditNoteEgresoMovements(ncUsdRec, ACCOUNTS, {
      relatedIsPpd: true,
      relatedOriginalTipoCambioByUuid: { 'PPD-USD-1': 20 }
    });
    const ivaPendLine = resRec.movements.find((m) => m.accountCode.startsWith('119-01'));
    const isrPendLine = resRec.movements.find((m) => m.accountCode === '216-02-001');
    const ivaRetPendLine = resRec.movements.find((m) => m.accountCode === '216-02-002');
    expect(ivaPendLine?.abono).toBe(320); // 16 USD * 20 historicTc
    expect(isrPendLine?.cargo).toBe(200); // 10 USD * 20 historicTc
    expect(ivaRetPendLine?.cargo).toBe(213.4); // 10.67 USD * 20 historicTc
    const totalCargo = resRec.movements.reduce((s, m) => s + m.cargo, 0);
    const totalAbono = resRec.movements.reduce((s, m) => s + m.abono, 0);
    expect(Math.round(totalCargo * 100)).toBe(Math.round(totalAbono * 100));

    const mxnRep = makeCfdi({
      uuid: 'REP-MXN-ZERO-W',
      tipoComprobante: 'P',
      direction: 'EMITIDO',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 1000,
      ivaTrasladado: 160,
      total: 1160,
      relatedDocs: [
        { idDocumento: 'INV-MXN-1', numParcialidad: 1, impSaldoAnt: 1160, impPagado: 1160, impSaldoInsoluto: 0, monedaDr: 'MXN' }
      ]
    });
    const repPol = buildPaymentRepMovements(mxnRep, ACCOUNTS, {
      relatedDocsMetaByUuid: {
        'INV-MXN-1': { moneda: 'MXN', ivaTrasladadoMxn: 0, totalMxn: 1160 }
      }
    });
    expect(repPol.movements.some((m) => m.accountCode.startsWith('701') || m.accountCode.startsWith('702'))).toBe(false);
    expect(repPol.movements.find((m) => m.accountCode.startsWith('209-01'))?.cargo).toBe(160);
    expect(repPol.movements.find((m) => m.accountCode.startsWith('208-01'))?.abono).toBe(160);
  });

  test('5. [AL-10] cancelledInvoiceUuids prevents active REPs/NCs from corrupting aging/cash-basis & exposes overAppliedCreditMxn', () => {
    const cancelledPpd = makeCfdi({
      id: 'ppd-canc',
      uuid: 'PPD-CANC-1',
      metodoPago: 'PPD',
      statusSat: 'CANCELADO',
      total: 1160
    });
    const activeRepToCancelled = makeCfdi({
      id: 'rep-canc',
      uuid: 'REP-TO-CANC-1',
      tipoComprobante: 'P',
      fechaPago: '2026-10-20',
      subtotal: 1000,
      ivaTrasladado: 160,
      total: 1160,
      uuidRelacionado: 'PPD-CANC-1',
      relatedDocs: [{ idDocumento: 'PPD-CANC-1', numParcialidad: 1, impSaldoAnt: 1160, impPagado: 1160, impSaldoInsoluto: 0, monedaDr: 'MXN' }]
    });
    const cash = computeCashBasisFiscalSummary({
      company: COMPANY,
      ejercicio: 2026,
      periodo: 10,
      cfdis: [cancelledPpd, activeRepToCancelled]
    });
    expect(cash.ingresosPeriodo).toBe(0);
    expect(cash.ivaTrasladadoCobradoPeriodo).toBe(0);

    const activePpd = makeCfdi({
      id: 'ppd-act',
      uuid: 'PPD-ACT-1',
      metodoPago: 'PPD',
      total: 1000
    });
    const overNc = makeCfdi({
      id: 'nc-over',
      uuid: 'NC-OVER-1',
      tipoComprobante: 'E',
      total: 1250,
      uuidRelacionado: 'PPD-ACT-1'
    });
    const aging = computeCxcCxpAging({
      companyId: COMPANY.id,
      cfdis: [cancelledPpd, activeRepToCancelled, activePpd, overNc],
      asOfIso: '2026-10-31'
    });
    expect(aging.cxcTotal).toBe(0);
    expect(aging.overAppliedCreditMxn).toBe(250);
    expect((aging.cxcItems[0] as { overAppliedCreditMxn?: number } | undefined)?.overAppliedCreditMxn).toBe(250);
    expect(aging.cxcItems[0]?.saldoInsolutoMxn).toBe(0);
  });

  test('6. [ME-05] auto-poliza-rules splits taxBreakdown rates across rate-specific accounts and labels 8% IVA correctly', () => {
    const customAccounts: Account[] = [
      ...ACCOUNTS,
      { id: 'acc-401-8', companyId: COMPANY.id, code: '401-01-008', name: 'Ventas Tasa 8% Frontera', type: 'INGRESOS', nature: 'ACREEDORA', parentCode: '401-00-000', level: 3, isAffectable: true, satGroupCode: '401.01', currency: 'MXN', initialBalance: 0 },
      { id: 'acc-401-0', companyId: COMPANY.id, code: '401-04-001', name: 'Ventas Tasa 0%', type: 'INGRESOS', nature: 'ACREEDORA', parentCode: '401-00-000', level: 3, isAffectable: true, satGroupCode: '401.04', currency: 'MXN', initialBalance: 0 },
      { id: 'acc-401-ex', companyId: COMPANY.id, code: '401-07-001', name: 'Ventas Exentas', type: 'INGRESOS', nature: 'ACREEDORA', parentCode: '401-00-000', level: 3, isAffectable: true, satGroupCode: '401.07', currency: 'MXN', initialBalance: 0 },
      { id: 'acc-208-8', companyId: COMPANY.id, code: '208-01-008', name: 'IVA Trasladado Cobrado 8%', type: 'PASIVO', nature: 'ACREEDORA', parentCode: '208-00-000', level: 3, isAffectable: true, satGroupCode: '208.01', currency: 'MXN', initialBalance: 0 }
    ];

    const mixedCfdi = makeCfdi({
      subtotal: 1800,
      ivaTrasladado: 200,
      total: 2000,
      taxBreakdown: { base16: 1000, iva16: 160, base8: 500, iva8: 40, base0: 200, baseExento: 100, ieps: 0 }
    });
    const polMixed = buildStandardIngresoMovements(mixedCfdi, customAccounts);
    expect(polMixed.movements.find((m) => m.accountCode === '401-01-001')?.abono).toBe(1000);
    expect(polMixed.movements.find((m) => m.accountCode === '401-01-008')?.abono).toBe(500);
    expect(polMixed.movements.find((m) => m.accountCode === '401-04-001')?.abono).toBe(200);
    expect(polMixed.movements.find((m) => m.accountCode === '401-07-001')?.abono).toBe(100);
    expect(polMixed.movements.find((m) => m.accountCode === '208-01-001')?.abono).toBe(160);
    expect(polMixed.movements.find((m) => m.accountCode === '208-01-008')?.abono).toBe(40);

    const frontera8Only = makeCfdi({
      subtotal: 1000,
      ivaTrasladado: 80,
      total: 1080,
      taxBreakdown: { base16: 0, iva16: 0, base8: 1000, iva8: 80, base0: 0, baseExento: 0, ieps: 0 }
    });
    const pol8 = buildStandardIngresoMovements(frontera8Only, ACCOUNTS);
    const ivaLine = pol8.movements.find((m) => m.accountCode.startsWith('208-01'));
    expect(ivaLine?.concepto).toContain('IVA 8%');
    expect(ivaLine?.concepto).not.toContain('IVA 16%');
  });
});
