import { expect, test } from 'bun:test';
import { buildLibreCargaProposal as build, minimumReviewDate } from '../src/lib/librecarga/propuesta';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { cfdi, context, day, event, uuid } from './librecarga-fixtures';

const paid = '2026-08-12', replacement = 'A0000000-0000-4000-8000-000000000002';
// Factura sintética por 116 USD a 17.00. Sólo el cobro mueve el banco y reconoce el diferencial.
for (const [rate, mxn, vat, fx] of [
  [17.1092, 1984.67, 273.75, 12.67],
  [17.0218, 1974.53, 272.35, 2.53],
  [17.0638, 1979.40, 273.02, 7.40],
  [16.9460, 1965.74, 271.14, -6.26],
] as const) {
  test('REP sustituto a ' + rate + ' conserva el TC del pago aunque se timbre meses después', () => {
    const c = context();
    c.accounts.find(a => a.id === 'acc-bancos')!.currency = 'USD';
    c.options.date = paid;
    const receipt = event('receipt', {
      date: paid, currency: 'USD', amount: 116, rate, fx,
      applications: [{ id: 'aplicacion', uuid, amount: 116, applied: 116, currency: 'USD', rate: 17 }],
    });
    c.documents = [cfdi(receipt, { fecha: '2026-08-01', moneda: 'USD', tipoCambio: 17 })];
    const collection = build(receipt, c);
    const rep = event('rep', {
      date: day, paymentOn: paid, uuid: replacement, relatedUuid: uuid, currency: 'USD', amount: 116, rate,
    });
    rep.source = 'customer:r1';
    const xml = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20"
      xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" TipoDeComprobante="P"
      Fecha="${day}T12:00:00" Moneda="XXX" SubTotal="0" Total="0">
      <cfdi:CfdiRelacionados TipoRelacion="04">
        <cfdi:CfdiRelacionado UUID="A0000000-0000-4000-8000-000000000003"/>
      </cfdi:CfdiRelacionados>
      <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Empresa"/>
      <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Cliente" UsoCFDI="CP01"/>
      <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Descripcion="Pago" Importe="0"/></cfdi:Conceptos>
      <cfdi:Complemento>
        <pago20:Pagos Version="2.0">
          <pago20:Totales MontoTotalPagos="${mxn}" TotalTrasladosBaseIVA16="${(rate * 100).toFixed(2)}"
            TotalTrasladosImpuestoIVA16="${vat}"/>
          <pago20:Pago FechaPago="${paid}T10:00:00" FormaDePagoP="03" MonedaP="USD" TipoCambioP="${rate.toFixed(4)}" Monto="116">
            <pago20:DoctoRelacionado IdDocumento="${uuid}" MonedaDR="USD" EquivalenciaDR="1"
              NumParcialidad="1" ImpSaldoAnt="116" ImpPagado="116" ImpSaldoInsoluto="0" ObjetoImpDR="02"/>
          </pago20:Pago>
        </pago20:Pagos>
        <tfd:TimbreFiscalDigital UUID="${replacement}" FechaTimbrado="${day}T12:00:01"/>
      </cfdi:Complemento>
    </cfdi:Comprobante>`;
    c.cfdi = cfdi(rep, parseCfdiXmlString(xml, { requireStamp: true }));
    expect(c.cfdi).toMatchObject({ total: mxn, moneda: 'MXN', tipoCambio: 1, uuidRelacionado: uuid });
    expect(minimumReviewDate(rep)).toBe(paid);
    const fiscal = build(rep, c);
    expect(fiscal.poliza).toMatchObject({ tipo: 'DIARIO', fecha: paid, cfdiUuid: replacement });
    expect(fiscal.movements.map(m => m.cargo + m.abono)).toEqual([vat, vat]);
    const bank = [...collection.movements, ...fiscal.movements].filter(m => m.accountId === 'acc-bancos');
    expect(bank).toHaveLength(1);
    expect(bank[0]).toMatchObject({ cargo: mxn, cargoMe: 116, tipoCambio: rate });
    rep.data.paymentOn = day;
    expect(() => build(rep, { ...c, options: { ...c.options, date: day } })).toThrow('fecha de pago');
    rep.data.paymentOn = paid;
    c.cfdi.relatedDocs![0]!.pagoTipoCambio = 17.0245;
    expect(() => build(rep, c)).toThrow('tipo de cambio del pago');
    rep.data.rate = 1;
    expect(() => build(rep, c)).toThrow('tipo de cambio válido');
  });
}
