import { describe, expect, test } from 'bun:test';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';

const UUID = '11111111-2222-3333-4444-555555555555';
const NS =
  'xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:nomina12="http://www.sat.gob.mx/nomina12"';

function cfdi(attrs: string, body: string): string {
  return `<?xml version="1.0"?><cfdi:Comprobante ${NS} Version="4.0" Fecha="2026-03-10T10:00:00" ${attrs}>
<cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor"/><cfdi:Receptor Rfc="BBB020202BBB" Nombre="Receptor" UsoCFDI="G03"/>
${body}
<cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${UUID}"/></cfdi:Complemento></cfdi:Comprobante>`;
}

describe('ronda16 ola2 cfdi-full-parser', () => {
  test('Pago 2.0: TrasladoDR/RetencionDR se convierten con 1/EquivalenciaDR', () => {
    const xml = `<?xml version="1.0"?><cfdi:Comprobante ${NS} Version="4.0" Fecha="2026-03-10T10:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
<cfdi:Emisor Rfc="AAA010101AAA" Nombre="E"/><cfdi:Receptor Rfc="BBB020202BBB" Nombre="R"/>
<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0"/></cfdi:Conceptos>
<cfdi:Complemento>
<pago20:Pagos Version="2.0">
<pago20:Pago FechaPago="2026-03-05T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="1160.00">
<pago20:DoctoRelacionado IdDocumento="AAAAAAAA-0000-0000-0000-000000000001" MonedaDR="USD" EquivalenciaDR="0.05" NumParcialidad="1" ImpSaldoAnt="100" ImpPagado="58" ImpSaldoInsoluto="42" ObjetoImpDR="02">
<pago20:ImpuestosDR>
<pago20:RetencionesDR><pago20:RetencionDR BaseDR="50" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.106667" ImporteDR="5.33"/></pago20:RetencionesDR>
<pago20:TrasladosDR><pago20:TrasladoDR BaseDR="50" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="8"/></pago20:TrasladosDR>
</pago20:ImpuestosDR>
</pago20:DoctoRelacionado>
</pago20:Pago>
</pago20:Pagos>
<tfd:TimbreFiscalDigital UUID="${UUID}"/>
</cfdi:Complemento></cfdi:Comprobante>`;
    const p = parseCfdiFull(xml)!;
    // 1 USD(DR) = 0.05 ⇒ importes DR en USD * (1/0.05) = *20
    expect(p.taxBreakdown?.base16).toBe(1000);
    expect(p.taxBreakdown?.iva16).toBe(160);
    expect(p.ivaTrasladado).toBe(160);
    expect(p.ivaRetenido).toBeCloseTo(106.6, 1);
  });

  test('Pago 2.0: guarda fechaPago por cada <Pago> en relatedDocs', () => {
    const xml = `<?xml version="1.0"?><cfdi:Comprobante ${NS} Version="4.0" Fecha="2026-03-10T10:00:00" TipoDeComprobante="P" SubTotal="0" Total="0">
<cfdi:Emisor Rfc="AAA010101AAA" Nombre="E"/><cfdi:Receptor Rfc="BBB020202BBB" Nombre="R"/>
<cfdi:Complemento>
<pago20:Pagos Version="2.0">
<pago20:Pago FechaPago="2026-03-05T12:00:00" MonedaP="MXN" Monto="100"><pago20:DoctoRelacionado IdDocumento="AAAAAAAA-0000-0000-0000-000000000001" NumParcialidad="1" ImpSaldoAnt="200" ImpPagado="100" ImpSaldoInsoluto="100"/></pago20:Pago>
<pago20:Pago FechaPago="2026-03-20T12:00:00" MonedaP="MXN" Monto="50"><pago20:DoctoRelacionado IdDocumento="AAAAAAAA-0000-0000-0000-000000000002" NumParcialidad="1" ImpSaldoAnt="50" ImpPagado="50" ImpSaldoInsoluto="0"/></pago20:Pago>
</pago20:Pagos>
<tfd:TimbreFiscalDigital UUID="${UUID}"/>
</cfdi:Complemento></cfdi:Comprobante>`;
    const p = parseCfdiFull(xml)!;
    expect(p.fechaPago).toBe('2026-03-05');
    expect(p.relatedDocs?.map((d) => d.fechaPago)).toEqual(['2026-03-05', '2026-03-20']);
  });

  test('Tipo E multi-UUID: prioriza 01/02/03 sobre 04 y puebla relatedDocs', () => {
    const xml = cfdi(
      'TipoDeComprobante="E" SubTotal="100" Total="116"',
      `<cfdi:CfdiRelacionados TipoRelacion="04"><cfdi:CfdiRelacionado UUID="CCCCCCCC-0000-0000-0000-000000000004"/></cfdi:CfdiRelacionados>
<cfdi:CfdiRelacionados TipoRelacion="01"><cfdi:CfdiRelacionado UUID="CCCCCCCC-0000-0000-0000-000000000001"/></cfdi:CfdiRelacionados>
<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="NC" ValorUnitario="100" Importe="100"/></cfdi:Conceptos>
<cfdi:Impuestos TotalImpuestosTrasladados="16"><cfdi:Traslados><cfdi:Traslado Base="100" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="16"/></cfdi:Traslados></cfdi:Impuestos>`
    );
    const p = parseCfdiFull(xml)!;
    expect(p.uuidRelacionado).toBe('CCCCCCCC-0000-0000-0000-000000000001');
    expect(p.uuidsRelacionados).toEqual([
      'CCCCCCCC-0000-0000-0000-000000000001',
      'CCCCCCCC-0000-0000-0000-000000000004'
    ]);
    expect(p.relatedDocs?.length).toBe(2);
    expect(p.relatedDocs?.[0]?.idDocumento).toBe('CCCCCCCC-0000-0000-0000-000000000001');
  });

  test('CFDI mixto 16%+0%: conserva base0 por concepto', () => {
    const xml = cfdi(
      'TipoDeComprobante="I" SubTotal="300" Total="316"',
      `<cfdi:Conceptos>
<cfdi:Concepto ClaveProdServ="1" Cantidad="1" ClaveUnidad="ACT" Descripcion="A" ValorUnitario="100" Importe="100" ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="100" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="16"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>
<cfdi:Concepto ClaveProdServ="2" Cantidad="1" ClaveUnidad="ACT" Descripcion="B" ValorUnitario="200" Importe="200" ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="200" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.000000" Importe="0.00"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>
</cfdi:Conceptos>
<cfdi:Impuestos TotalImpuestosTrasladados="16"><cfdi:Traslados><cfdi:Traslado Base="100" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="16"/></cfdi:Traslados></cfdi:Impuestos>`
    );
    const p = parseCfdiFull(xml)!;
    expect(p.taxBreakdown?.base16).toBe(100);
    expect(p.taxBreakdown?.base0).toBe(200);
    expect(p.taxBreakdown?.baseExento).toBe(0);
  });

  test('Nómina: suma todos los nodos <Nomina>', () => {
    const xml = cfdi(
      'TipoDeComprobante="N" SubTotal="0" Total="0"',
      `<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111505" Cantidad="1" ClaveUnidad="ACT" Descripcion="Nomina" ValorUnitario="0" Importe="0"/></cfdi:Conceptos>
<cfdi:Complemento>
<nomina12:Nomina FechaPago="2026-03-15" TotalPercepciones="1000" TotalDeducciones="150" TotalOtrosPagos="0"><nomina12:Deducciones TotalImpuestosRetenidos="100" TotalOtrasDeducciones="50"/></nomina12:Nomina>
<nomina12:Nomina FechaPago="2026-03-31" TotalPercepciones="500" TotalDeducciones="40" TotalOtrosPagos="10"><nomina12:Deducciones TotalImpuestosRetenidos="40"/></nomina12:Nomina>
</cfdi:Complemento>`
    );
    const p = parseCfdiFull(xml)!;
    expect(p.fechaPago).toBe('2026-03-15');
    expect(p.subtotal).toBe(1510);
    expect(p.isrRetenido).toBe(140);
    expect(p.descuento).toBe(50);
    expect(p.total).toBe(1320);
  });

  test('IEPS-only por concepto va a baseExento; Exento IVA con IEPS no duplica', () => {
    const xml = cfdi(
      'TipoDeComprobante="I" SubTotal="100" Total="108"',
      `<cfdi:Conceptos>
<cfdi:Concepto ClaveProdServ="1" Cantidad="1" ClaveUnidad="ACT" Descripcion="Tabaco" ValorUnitario="100" Importe="100" ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="100" Impuesto="003" TipoFactor="Tasa" TasaOCuota="0.080000" Importe="8"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>
</cfdi:Conceptos>
<cfdi:Impuestos TotalImpuestosTrasladados="8"><cfdi:Traslados><cfdi:Traslado Base="100" Impuesto="003" TipoFactor="Tasa" TasaOCuota="0.080000" Importe="8"/></cfdi:Traslados></cfdi:Impuestos>`
    );
    const p = parseCfdiFull(xml)!;
    expect(p.taxBreakdown?.ieps).toBe(8);
    expect(p.taxBreakdown?.baseExento).toBe(100);
    expect(p.taxBreakdown?.base16).toBe(0);
  });

  test('paridad con cfdi-xml: INVALID_CFDI_DISCOUNT, fallbacks claveProdServ/RFC y Nómina otrosPagosNomina', () => {
    const badDiscountXml = cfdi(
      'TipoDeComprobante="I" SubTotal="100.00" Descuento="120.00" Total="0.00"',
      '<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="80101500" Cantidad="1" Descripcion="Desc" ValorUnitario="100" Importe="100"/></cfdi:Conceptos>'
    );
    expect(() => parseCfdiFull(badDiscountXml)).toThrow(/INVALID_CFDI_DISCOUNT/);

    const fallbackXml = `<?xml version="1.0"?><cfdi:Comprobante ${NS} Version="4.0" Fecha="2026-03-10T10:00:00" TipoDeComprobante="I" SubTotal="100" Total="100">
<cfdi:Emisor Nombre="Emisor"/><cfdi:Receptor Nombre="Receptor"/>
<cfdi:Conceptos><cfdi:Concepto Cantidad="1" Descripcion="Sin clave" ValorUnitario="100" Importe="100"/></cfdi:Conceptos>
<cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${UUID}"/></cfdi:Complemento></cfdi:Comprobante>`;
    const pf = parseCfdiFull(fallbackXml)!;
    expect(pf.emisorRfc).toBe('XAXX010101000');
    expect(pf.receptorRfc).toBe('XAXX010101000');
    expect(pf.claveProdServ).toBe('80101500');

    const nominaOtrosXml = cfdi(
      'TipoDeComprobante="N" SubTotal="1000" Total="900"',
      `<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111505" Cantidad="1" Descripcion="Nom" ValorUnitario="1000" Importe="1000"/></cfdi:Conceptos>
<cfdi:Complemento>
<nomina12:Nomina FechaPago="2026-03-15" TotalPercepciones="1000" TotalOtrosPagos="250" TotalDeducciones="100"><nomina12:Deducciones TotalImpuestosRetenidos="100"/></nomina12:Nomina>
</cfdi:Complemento>`
    );
    const pn = parseCfdiFull(nominaOtrosXml)!;
    expect(pn.otrosPagosNomina).toBe(250);
    expect(pn.subtotal).toBe(1250);
    expect(pn.total).toBe(1150);
  });
});
