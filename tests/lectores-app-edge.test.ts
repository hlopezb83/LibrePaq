import { expect, test } from 'bun:test';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';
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
