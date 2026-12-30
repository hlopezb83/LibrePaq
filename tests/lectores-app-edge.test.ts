import { expect, test } from 'bun:test';
import { decodeXmlEntities as localDecode, parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { decodeXmlEntities as edgeDecode, parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';
import { normalizeBankDate, parseGeminiBankJson } from '../src/shared/gemini-bank-extractor';
import { sanitizeSentryValue } from '../src/lib/sentry-sanitizer';
import { sanitizeTelemetryValue } from '../supabase/functions/_shared/edge-telemetry';

function pagos(inner: string) {
  const xml = `<Comprobante Version="4.0" Fecha="2026-10-01T10:30:00" TipoDeComprobante="P" Moneda="XXX" Total="0" SubTotal="0">
    <Emisor Rfc="AAA010101AAA" Nombre="Caf&#xe9; &amp; &#78;orte"/><Receptor Rfc="BBB010101BBB" Nombre="Cliente"/>
    <Conceptos><Concepto ClaveProdServ="84111506" Descripcion="Pago" Importe="0"/></Conceptos>
    <Complemento><Pagos Version="2.0">${inner}</Pagos>
      <TimbreFiscalDigital UUID="A923BE3D-998B-4EED-8173-123456789ABC"/></Complemento>
  </Comprobante>`;
  return { local: parseCfdiXmlString(xml), edge: parseCfdiFull(xml)! };
}

test('El REP conserva el redondeo de cada lector y el indicador de tipo de cambio faltante', () => {
  const { local, edge } = pagos(`<Pago MonedaP="USD" Monto="1.335">
    <DoctoRelacionado IdDocumento="a" MonedaDR="USD" ImpPagado="1.335"/>
  </Pago>`);
  for (const p of [local, edge]) {
    expect(p.emisorNombre).toBe('Café & Norte');
    expect(p.tipoCambioInvalido).toBe(true);
    expect(p.moneda).toBe('USD');
  }
  expect([local.total, local.relatedDocs?.[0]?.impPagado]).toEqual([1.33, 1.33]);
  expect([edge.total, edge.relatedDocs?.[0]?.impPagado]).toEqual([1.34, 1.34]);
});

test('El REP conserva ceros explícitos, tasa 8%, tasa no clasificada e impuestos por nodo', () => {
  const { local, edge } = pagos(`<Pago MonedaP="MXN" Monto="108">
    <DoctoRelacionado IdDocumento="a" MonedaDR="MXN" ImpPagado="108"/>
    <TrasladoP ImpuestoP="002" TipoFactorP="Tasa" TasaOCuotaP="0.08" BaseP="100" ImporteP="8"/>
  </Pago><Pago MonedaP="MXN" Monto="116">
    <DoctoRelacionado IdDocumento="b" MonedaDR="MXN" ImpPagado="116"/>
    <TrasladoP ImpuestoP="002" TipoFactorP="Tasa" TasaOCuotaP="0.12" BaseP="0" Base="123" ImporteP="16"/>
    <RetencionP ImpuestoP="001" ImporteP="0" Importe="1"/>
  </Pago>`);
  for (const p of [local, edge]) {
    expect(p.taxBreakdown).toMatchObject({ base8: 100, iva8: 8, iva16: 16 });
    expect(p.relatedDocs?.map(d => d.idDocumento)).toEqual(['A', 'B']);
  }
  expect([local.subtotal, local.isrRetenido]).toEqual([200, 0]);
  expect([edge.subtotal, edge.isrRetenido]).toEqual([223, 1]);
  expect(local.relatedDocs?.[1]?.impuestosPago?.base16).toBe(100);
  expect(edge.relatedDocs?.[1]).not.toHaveProperty('impuestosPago');
});

test('El lector de banco acepta JSON delimitado e ignora una fecha imposible', () => {
  expect(normalizeBankDate('31 FEB 26')).toBe('');
  expect(parseGeminiBankJson('texto ```json\n{"banco":"Caja","movimientos":[]}\n``` fin')?.banco).toBe('Caja');
});

test('La telemetría limita arreglos y profundidad y conserva el tratamiento de valores no JSON', () => {
  const data = { items: Array(51).fill('uno'), nested: [{ inner: { deep: {} } }], sueldo: 45000 };
  for (const clean of [sanitizeSentryValue, sanitizeTelemetryValue]) {
    expect(clean(data)).toEqual({ items: Array(50).fill('uno'), nested: [{ inner: { deep: '[TRUNCATED]' } }], sueldo: '[REDACTED]' });
  }
  const label = Symbol('demo@example.invalid');
  expect(sanitizeSentryValue(label)).toBe('Symbol(demo@example.invalid)');
  expect(sanitizeTelemetryValue(label)).toBe('Symbol([REDACTED_EMAIL])');
});

test('En facturas sin desglose se infiere 8% o 16% y la retención global se atribuye al ISR', () => {
  for (const iva of [8,16,12]) {
    const detalle = iva === 12
      ? '<Traslados><Traslado Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.12" Importe="12" Base="100"/></Traslados>'
      : '';
    const xml = `<Comprobante Version="4.0" Fecha="2026-02-01T10:30:00" TipoDeComprobante="I"
      Moneda="MXN" SubTotal="105" Descuento="5" Total="${100+iva-2}">
      <Emisor Rfc="AAA010101AAA"/><Receptor Rfc="BBB010101BBB"/>
      <Conceptos><Concepto ClaveProdServ="01010101" Descripcion="Muestra" Importe="105" Descuento="5" ObjetoImp="02"/></Conceptos>
      <Impuestos TotalImpuestosTrasladados="${iva}" TotalImpuestosRetenidos="2">${detalle}</Impuestos>
      <Complemento><TimbreFiscalDigital UUID="A923BE3D-998B-4EED-8173-123456789ABC"/></Complemento>
    </Comprobante>`;
    for (const result of [parseCfdiXmlString(xml),parseCfdiFull(xml)]) {
      expect(result).toMatchObject({ivaTrasladado:iva, isrRetenido:2, ivaRetenido:0, total:100+iva-2});
      expect(result?.taxBreakdown).toMatchObject(iva === 8
        ? {base8:100, iva8:8, base16:0, iva16:0}
        : {base8:0, iva8:0, base16:100, iva16:iva});
    }
  }
});

test('Los dos lectores dejan intactas las entidades fuera de rango', () => {
  for (const decode of [localDecode, edgeDecode]) {
    expect(decode('&#0; &#1114112; &#x0; &#x110000; &amp;')).toBe('&#0; &#1114112; &#x0; &#x110000; &');
  }
});

test('Una nómina sin importes de complemento toma el subtotal y descuento del comprobante', () => {
  for (const content of ['', '<Nomina>sin detalle</Nomina>', '<Nomina TotalOtrosPagos="15"/>']) {
    const xml = `<Comprobante TipoDeComprobante="N" SubTotal="800.25" Descuento="70" Total="730.25" Fecha="2026-03-12">
      <Complemento>${content}<TimbreFiscalDigital UUID="A923BE3D-998B-4EED-8173-123456789ABC"/></Complemento>
    </Comprobante>`;
    for (const result of [parseCfdiXmlString(xml), parseCfdiFull(xml)]) {
      expect(result).toMatchObject({subtotal:800.25, descuento:70, total:730.25, formaPago:'99'});
      expect(result?.otrosPagosNomina).toBe(content.includes('TotalOtrosPagos') ? 15 : 0);
    }
  }
});

test('Un traslado sin tasa reconocida y con importe negativo conserva la diferencia histórica de IVA', () => {
  const xml = `<Comprobante TipoDeComprobante="I" Fecha="2026-03-12" SubTotal="100" Total="88">
    <Impuestos><Traslados>
      <Traslado Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.12" Base="100" Importe="-12"/>
    </Traslados></Impuestos>
    <Complemento><TimbreFiscalDigital UUID="A923BE3D-998B-4EED-8173-123456789ABC"/></Complemento>
  </Comprobante>`;
  expect(parseCfdiXmlString(xml).ivaTrasladado).toBe(-12);
  expect(parseCfdiFull(xml)?.ivaTrasladado).toBe(0);
});
