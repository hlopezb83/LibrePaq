import './setup-test-db';
import { describe, expect, test } from 'bun:test';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { buildDiot54BatchLine, resolveDiotDocAmounts, validateDiotBatchLines } from '../src/shared/engine/diot-txt';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { normalizeForeignNoCfdiRecord } from '../src/shared/cfdi-xml-foreign';
import type { AccountWithBalance, CfdiDocument, Company, ThirdPartyRecord } from '../src/shared/types';

const company: Company = {
  id: 'comp_r16_o4', rfc: 'R16260101AA1', name: 'Empresa R16 O4', regimenFiscal: '601', codigoPostal: '06700',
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

const repXml = (pagos: string) => `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-06-20T12:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="PRO010101AA1" Nombre="Proveedor SA" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="R16260101AA1" Nombre="Empresa R16 O4" DomicilioFiscalReceptor="06000" RegimenFiscalReceptor="601" UsoCFDI="CP01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/></cfdi:Conceptos>
  <cfdi:Complemento><pago20:Pagos Version="2.0">${pagos}</pago20:Pagos><tfd:TimbreFiscalDigital UUID="REP-XML-1" FechaTimbrado="2026-06-20T12:05:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;

const run = (cfdis: CfdiDocument[], extra: Partial<Parameters<typeof computeDiotReportData>[0]> = {}) =>
  computeDiotReportData({
    company, ejercicio: 2026, periodo: 6, cfdis, polizaIdsInPeriod: new Set(['p1', 'p2', 'p3']), trialBalance: tb(), ...extra
  });

describe('Ronda 16 Ola 4 — DIOT', () => {
  test('P0-8: tipo 15 / operación 87 emite XAXX010101000 en Campo 3', () => {
    const cols = buildDiot54BatchLine({
      rfc: '', nombre: 'Público', tipoTercero: '15', tipoOperacion: '85', actosPagados16: 100, ivaAcreditable16: 16, ivaRetenido: 0
    }).split('|');
    expect(cols[0]).toBe('15');
    expect(cols[1]).toBe('87');
    expect(cols[2]).toBe('XAXX010101000');
  });

  test('P0-9: con proporción < 1 el IVA acreditable va a campos proporcionales 19/21/23/25/27', () => {
    const diot = run([cfdi()], { prorationFactor: 0.5 });
    const cols = diot.rows[0]!.batchLine.split('|');
    expect(cols[21]).toBe('');
    expect(cols[22]).toBe('80');
    const full = run([cfdi()], { prorationFactor: 1 }).rows[0]!.batchLine.split('|');
    expect(full[21]).toBe('160');
    expect(full[22]).toBe('');
    const sur = buildDiot54BatchLine({
      rfc: 'SUR010101AA1', nombre: 'S', tipoTercero: '04', tipoOperacion: '85', regionFronteriza: 'SUR',
      actosPagados16: 0, actosPagados8: 1000, ivaAcreditable16: 0, ivaAcreditable8: 80, ivaAcreditable8Proporcional: 80, ivaRetenido: 0
    }).split('|');
    expect(sur[19]).toBe('');
    expect(sur[20]).toBe('80');
  });

  test('P0-10: REP sin impuestos explícitos marca isSyntheticFallback y hereda tasa/deducibilidad del PPD', () => {
    const parsed = parseCfdiXmlString(repXml('<pago20:Pago FechaPago="2026-06-10T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="1160.00"><pago20:DoctoRelacionado IdDocumento="PPD-UUID-1" NumParcialidad="1" ImpSaldoAnt="1160.00" ImpPagado="1160.00" ImpSaldoInsoluto="0.00"/></pago20:Pago>'));
    expect(parsed.taxBreakdown?.isSyntheticFallback).toBe(true);

    const ppd = cfdi({ id: 'ppd', uuid: 'PPD-UUID-1', metodoPago: 'PPD', fecha: '2026-05-01', deductiblePct: 50, polizaId: 'p2' });
    const rep = cfdi({
      id: 'rep', uuid: 'REP-1', tipoComprobante: 'P', metodoPago: 'PPD', subtotal: 1160, ivaTrasladado: 0, total: 1160,
      taxBreakdown: parsed.taxBreakdown, relatedDocs: parsed.relatedDocs, polizaId: 'p1', fechaPago: '2026-06-10'
    });
    const diot = run([ppd, rep]);
    const row = diot.rows[0]!;
    expect(row.actosPagados16).toBe(1000);
    expect(row.ivaAcreditable16).toBeCloseTo(80, 2); // 160 * 50%
    const cols = row.batchLine.split('|');
    expect(cols[36]).toBe('80'); // Campo 37: no acreditable por no cumplir requisitos (deducibilidad)
  });

  test('P0-10: REP sintético sin PPD localizable no fabrica IVA (se mantiene base 0%)', () => {
    const rep = cfdi({
      id: 'rep2', uuid: 'REP-2', tipoComprobante: 'P', subtotal: 1160, ivaTrasladado: 0, total: 1160,
      taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 1160, baseExento: 0, ieps: 0, isSyntheticFallback: true },
      relatedDocs: [{ idDocumento: 'NOPE', numParcialidad: 1, impSaldoAnt: 1160, impPagado: 1160, impSaldoInsoluto: 0 }]
    });
    const row = run([rep]).rows[0]!;
    expect(row.actosPagados0).toBe(1160);
    expect(row.ivaAcreditable16).toBe(0);
  });

  test('P0-10: NC Tipo E se topa al monto efectivamente pagado del PPD', () => {
    const ppd = cfdi({ id: 'ppd', uuid: 'PPD-UUID-2', metodoPago: 'PPD', fecha: '2026-05-01', polizaId: 'p2' });
    const rep = cfdi({
      id: 'rep', uuid: 'REP-3', tipoComprobante: 'P', subtotal: 0, ivaTrasladado: 0, total: 580,
      taxBreakdown: { base16: 500, iva16: 80, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 },
      relatedDocs: [{ idDocumento: 'PPD-UUID-2', numParcialidad: 1, impSaldoAnt: 1160, impPagado: 580, impSaldoInsoluto: 580 }],
      polizaId: 'p1'
    });
    const nc = cfdi({
      id: 'nc', uuid: 'NC-1', tipoComprobante: 'E', metodoPago: 'PUE', subtotal: 1000, ivaTrasladado: 160, total: 1160,
      uuidRelacionado: 'PPD-UUID-2', polizaId: 'p3', taxBreakdown: { base16: 1000, iva16: 160, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
    });
    const row = run([ppd, rep, nc]).rows[0]!;
    // Pago 500 base - NC topada a 50% (580/1160) = 500 de devolución
    expect(row.ivaAcreditable16).toBeCloseTo(0, 2); // 80 - 80
    expect(row.batchLine.split('|')[12]).toBe('500');
  });

  test('P0-10: varios <Pago> en USD con TipoCambioP distinto se convierten a MXN por Pago', () => {
    const xml = repXml(`
      <pago20:Pago FechaPago="2026-06-01T12:00:00" FormaDePagoP="03" MonedaP="USD" TipoCambioP="18" Monto="100"><pago20:DoctoRelacionado IdDocumento="U1" MonedaDR="USD" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="100" ImpPagado="100" ImpSaldoInsoluto="0" ObjetoImpDR="01"/></pago20:Pago>
      <pago20:Pago FechaPago="2026-06-20T12:00:00" FormaDePagoP="03" MonedaP="USD" TipoCambioP="20" Monto="100"><pago20:DoctoRelacionado IdDocumento="U2" MonedaDR="USD" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="100" ImpPagado="100" ImpSaldoInsoluto="0" ObjetoImpDR="01"/></pago20:Pago>`);
    const parsed = parseCfdiXmlString(xml);
    expect(parsed.moneda).toBe('MXN');
    expect(parsed.total).toBe(3800);
    expect(parsed.relatedDocs!.map((d) => d.fechaPago)).toEqual(['2026-06-01', '2026-06-20']);
    expect(parsed.relatedDocs!.map((d) => d.pagoTipoCambio)).toEqual([18, 20]);
  });

  test('P1-4: extranjero sin CFDI exento se reporta como exento (Campo 50), no 0%', () => {
    const rec = normalizeForeignNoCfdiRecord(
      { companyId: company.id, isForeignNoCfdi: true, counterpartyName: 'Foreign Inc', conceptoPrincipal: 'Servicio exento', subtotal: 1000, moneda: 'MXN' },
      { rfc: company.rfc, name: company.name }
    );
    expect(rec.taxBreakdown.baseExento).toBe(1000);
    expect(rec.taxBreakdown.base0).toBe(0);
    const doc = cfdi({ emisorRfc: 'XEXX010101000', conceptoPrincipal: 'Servicio exento', ivaTrasladado: 0, total: 1000, isForeignNoCfdi: true,
      taxBreakdown: { ...rec.taxBreakdown, baseExento: 0, base0: 1000 } });
    const amt = resolveDiotDocAmounts(doc, undefined, { isForeign: true });
    expect(amt.baseExenta).toBe(1000);
    expect(amt.baseCero).toBe(0);
  });

  test('P1-4: importación 07/08 de extranjero sin CFDI va a Campos 14/16', () => {
    const rec = normalizeForeignNoCfdiRecord(
      { companyId: company.id, isForeignNoCfdi: true, counterpartyName: 'Foreign Inc', conceptoPrincipal: 'Licencia', subtotal: 2000, moneda: 'MXN', tipoOperacionDiot: '08' },
      { rfc: company.rfc, name: company.name }
    );
    expect(rec.tipoOperacionDiot).toBe('08');
    const doc = cfdi({ emisorRfc: 'XEXX010101000', ivaTrasladado: 0, total: 2000, subtotal: 2000, isForeignNoCfdi: true, taxBreakdown: rec.taxBreakdown });
    const amt = resolveDiotDocAmounts(doc, undefined, { isForeign: true, tipoOperacion: '08' });
    expect(amt.importacionesIntangibles16).toBe(2000);
    expect(amt.baseCero).toBe(0);
  });

  test('P2-2: validateDiotBatchLines advierte pais/idFiscal faltantes en extranjeros', () => {
    const noId = buildDiot54BatchLine({
      rfc: 'XEXX010101000', nombre: 'F', tipoTercero: '05', tipoOperacion: '85', actosPagados16: 0, ivaAcreditable16: 0, ivaRetenido: 0, pais: 'ZZZ'
    });
    const msgs = validateDiotBatchLines([{ rfc: 'XEXX010101000', nombre: 'F', batchLine: noId }]).map((w) => w.message).join(' | ');
    expect(msgs).toContain('Campo 4');
    expect(msgs).toContain('Campo 7');
    const ok = buildDiot54BatchLine({
      rfc: 'XEXX010101000', nombre: 'F', tipoTercero: '05', tipoOperacion: '85', actosPagados16: 0, ivaAcreditable16: 0, ivaRetenido: 0, idFiscal: 'X1', pais: 'USA'
    });
    expect(validateDiotBatchLines([{ rfc: 'X', nombre: 'F', batchLine: ok }])).toHaveLength(0);
  });

  test('regresión: terceros con tercero global 15 agrupados en una sola línea XAXX', () => {
    const tp: ThirdPartyRecord = {
      id: 'tp15', companyId: company.id, rfc: 'XAXX010101000', nombre: 'Público', rol: 'PROVEEDOR', tipoTerceroDiot: '15',
      tipoOperacionDiot: '85', cuentaOperacionCode: '601-01-001', cuentaContrapartidaCode: '201-01-001', tasaIvaDefault: 16,
      estatus69B: 'LIMPIO', updatedAt: '2026-06-01T00:00:00Z'
    };
    const diot = run([cfdi({ emisorRfc: 'XAXX010101000', uuid: 'NOCFDI-1' })], { thirdParties: [tp] });
    const cols = diot.rows[0]!.batchLine.split('|');
    expect(cols[0]).toBe('15');
    expect(cols[1]).toBe('87');
    expect(cols[2]).toBe('XAXX010101000');
  });
});
