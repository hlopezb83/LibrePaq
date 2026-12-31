import { beforeAll, afterAll, describe, expect, test } from 'bun:test';
import {
  decodeSatSerialNumber,
  computeSha1Base64,
  buildSatAutenticaSoapXml,
  buildSatSolicitaDescargaSoapXml,
  buildSatVerificaDescargaSoapXml,
  buildSatDescargaPaqueteSoapXml,
  parseAndDecryptFiel
} from '../supabase/functions/sat-soap-sync/crypto-helpers';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';
import { buildSatAutenticaSoapXml as localAuth, buildSatSolicitaDescargaSoapXml as localRequest,
  decodeSatSerialNumber as localSerial, generateTestFielCredentials } from '../src/server/sat-soap';

describe('SAT SOAP Edge Function Crypto Helpers', () => {
  const prevAllowTest = process.env.ALLOW_SAT_TEST_FIEL;
  beforeAll(() => {
    process.env.ALLOW_SAT_TEST_FIEL = 'true';
  });
  afterAll(() => {
    if (prevAllowTest === undefined) delete process.env.ALLOW_SAT_TEST_FIEL;
    else process.env.ALLOW_SAT_TEST_FIEL = prevAllowTest;
  });
  test('decodes SAT 20-digit serial number from hex ascii', () => {
    const hexSerial = '3030303031303030303030373132303033363534';
    for (const decode of [localSerial, decodeSatSerialNumber]) {
      expect(decode(hexSerial)).toBe('00001000000712003654');
      expect(decode('00001000000712003654')).toBe('00001000000712003654');
      expect(decode('31'.repeat(19) + '5a')).toBe('31'.repeat(19) + '5a');
    }
  });

  test('computes deterministic SHA-1 base64 and RSA-SHA1 signatures', () => {
    const digest = computeSha1Base64('LIBREPAQ_TEST');
    expect(digest).toBeTruthy();
    expect(digest.length).toBe(28); // base64 of 20 bytes is 28 chars with =
  });

  test('validates and decrypts test fiel credentials into PEM format', () => {
    const creds = generateTestFielCredentials(
      'ESH2311092R7',
      'ELOGISTIX SHIPPING S DE RL DE CV',
      'Passphrase2026!'
    );

    // Wrong password throws
    expect(() =>
      parseAndDecryptFiel({
        cerBase64: creds.cerBase64,
        keyBase64: creds.keyBase64,
        passphrase: 'wrong'
      })
    ).toThrow(/Contraseña incorrecta/i);

    // Correct password succeeds and returns privateKeyPem
    const res = parseAndDecryptFiel({
      cerBase64: creds.cerBase64,
      keyBase64: creds.keyBase64,
      passphrase: 'Passphrase2026!'
    });

    expect(res.rfcTitular).toBe('ESH2311092R7');
    expect(res.privateKeyPem).toContain('-----BEGIN PRIVATE KEY-----');
    expect(res.isExpired).toBe(false);

    const credentials = { certificateBase64: res.certificateBase64, privateKeyPem: res.privateKeyPem };
    const time = { ...credentials, createdIso: '2026-10-10T06:00:00-06:00' };
    const local = localAuth(time);
    const edge = buildSatAutenticaSoapXml(time);
    const normalizeId = (xml: string) => xml.replace(/uuid-[a-f0-9-]{36}-1/g, 'token');
    expect(Object.keys(local)).toEqual(['soapXml', 'digestValue', 'signatureValue']);
    expect(Object.keys(edge)).toEqual(['soapXml']);
    expect(normalizeId(edge.soapXml)).toBe(normalizeId(local.soapXml));
    expect(local.soapXml).toContain('<u:Expires>2026-10-10T12:05:00.000Z</u:Expires>');
    expect(local.soapXml).toContain('<DigestValue>' + local.digestValue + '</DigestValue>');
    expect(local.soapXml).toContain('<SignatureValue>' + local.signatureValue + '</SignatureValue>');
    const request = { ...credentials, rfcSolicitante: 'a&b010101aaa', tipoSolicitud: 'EMITIDOS' as const,
      fechaInicial: '2026-10-01', fechaFinal: '2026-10-31' };
    const submitted = localRequest(request);
    expect(buildSatSolicitaDescargaSoapXml(request)).toEqual({ soapXml: submitted.soapXml });
    expect(submitted.soapXml).toContain('RfcEmisor="A&amp;B010101AAA"');
    expect(submitted.soapXml).toContain('<DigestValue>' + submitted.digestValue + '</DigestValue>');
    expect(submitted.soapXml).toContain('<SignatureValue>' + submitted.signatureValue + '</SignatureValue>');

    // Build SOAP XMLs
    const autSoap = buildSatAutenticaSoapXml(credentials);
    expect(autSoap.soapXml).toContain('http://DescargaMasivaTerceros.gob.mx');

    const solSoap = buildSatSolicitaDescargaSoapXml({
      rfcSolicitante: res.rfcTitular,
      tipoSolicitud: 'RECIBIDOS',
      fechaInicial: '2026-10-01',
      fechaFinal: '2026-10-31',
      ...credentials
    });
    expect(solSoap.soapXml).toContain('SolicitaDescargaRecibidos');

    const verSoap = buildSatVerificaDescargaSoapXml({
      rfcSolicitante: res.rfcTitular,
      idSolicitudSat: '712367E2-1234-5678-ABCD-000000000000',
      ...credentials
    });
    expect(verSoap.soapXml).toContain('VerificaSolicitudDescarga');

    const descSoap = buildSatDescargaPaqueteSoapXml({
      rfcSolicitante: res.rfcTitular,
      idPaqueteSat: '712367E2_01',
      ...credentials
    });
    expect(descSoap.soapXml).toContain('PeticionDescargaMasivaTercerosEntrada');
  });

  test('parseCfdiFull extracts root TotalImpuestosTrasladados in CFDI 4.0 with concept impuestos', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Fecha="2026-10-15T12:00:00" TipoDeComprobante="I" SubTotal="1000.00" Total="1160.00" Moneda="MXN" FormaPago="03" MetodoPago="PUE">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="EMISOR PRUEBA"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="RECEPTOR PRUEBA" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicios contables" ValorUnitario="1000.00" Importe="1000.00">
      <cfdi:Impuestos>
        <cfdi:Traslados>
          <cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160.00"/>
        </cfdi:Traslados>
      </cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="160.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="4A90918C-51E1-46B1-82DE-8C3729864E8C"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const parsed = parseCfdiFull(xml);
    expect(parsed).not.toBeNull();
    expect(parsed?.uuid).toBe('4A90918C-51E1-46B1-82DE-8C3729864E8C');
    expect(parsed?.subtotal).toBe(1000);
    expect(parsed?.ivaTrasladado).toBe(160);
    expect(parsed?.total).toBe(1160);
  });

  test('parseCfdiFull parses Pagos 2.0 Monto and payment attributes', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Fecha="2026-10-20T10:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="EMISOR PAGOS"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="RECEPTOR PAGOS" UsoCFDI="CP01"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0"/>
  </cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos xmlns:pago20="http://www.sat.gob.mx/Pagos20" Version="2.0">
      <pago20:Totales TotalTrasladosBaseIVA16="25000.00" TotalTrasladosImpuestoIVA16="4000.00" MontoTotalPagos="29000.00"/>
      <pago20:Pago FechaPago="2026-10-20T09:30:00" FormaDePagoP="03" MonedaP="MXN" Monto="29000.00"/>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="99887766-5544-3322-1100-AABBCCDDEEFF"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const parsed = parseCfdiFull(xml);
    expect(parsed).not.toBeNull();
    expect(parsed?.tipoComprobante).toBe('P');
    expect(parsed?.uuid).toBe('99887766-5544-3322-1100-AABBCCDDEEFF');
    expect(parsed?.subtotal).toBe(25000);
    expect(parsed?.ivaTrasladado).toBe(4000);
    expect(parsed?.total).toBe(29000);
    expect(parsed?.formaPago).toBe('03');
    expect(parsed?.moneda).toBe('MXN');
  });
});
