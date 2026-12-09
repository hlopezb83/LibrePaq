import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  SAT_TEST_FIEL_RFC,
  buildSatAutenticaSoapXml,
  buildSatSolicitaDescargaSoapXml,
  decodeSatSerialNumber,
  generateTestFielCredentials,
  parseAndValidateFielCredentials
} from '../../server/sat-soap';

describe('SAT SOAP Web Service v1.5 — e.firma (.cer & .key) & XML-DSig Cryptography', () => {
  const prevAllowTest = process.env.ALLOW_SAT_TEST_FIEL;
  beforeAll(() => {
    process.env.ALLOW_SAT_TEST_FIEL = 'true';
  });
  afterAll(() => {
    if (prevAllowTest === undefined) delete process.env.ALLOW_SAT_TEST_FIEL;
    else process.env.ALLOW_SAT_TEST_FIEL = prevAllowTest;
  });

  test('decodes SAT 20-digit hex serial and restricts JSON test wrapper outside sandbox', () => {
    expect(decodeSatSerialNumber('3030303031303030303030373132303033363534')).toBe('00001000000712003654');
    delete process.env.ALLOW_SAT_TEST_FIEL;
    try {
      const nonDemo = generateTestFielCredentials('SLO2204159A1', 'EMPRESA REAL', 'FielSecreta2026');
      expect(() =>
        parseAndValidateFielCredentials({
          cerBase64: nonDemo.cerBase64,
          keyBase64: nonDemo.keyBase64,
          passphrase: 'FielSecreta2026',
          fallbackRfc: 'SLO2204159A1',
          fallbackNombre: 'EMPRESA REAL'
        })
      ).toThrow(/sandbox|demo|pruebas/i);

      const demoCreds = generateTestFielCredentials(SAT_TEST_FIEL_RFC, 'DEMO', 'FielSecreta2026');
      const demoParsed = parseAndValidateFielCredentials({
        cerBase64: demoCreds.cerBase64,
        keyBase64: demoCreds.keyBase64,
        passphrase: 'FielSecreta2026',
        fallbackRfc: SAT_TEST_FIEL_RFC,
        fallbackNombre: 'DEMO'
      });
      expect(demoParsed.rfcTitular).toBe(SAT_TEST_FIEL_RFC);
    } finally {
      process.env.ALLOW_SAT_TEST_FIEL = 'true';
    }
  });
  test('generates real RSA-2048 X.509 .cer + encrypted PKCS#8 .key, validates mathematical match and signs SOAP envelopes', () => {
    const creds = generateTestFielCredentials(
      'SLO2204159A1',
      'SOLUCIONES LOGISTICAS DEL NORTE SA DE CV',
      'FielSecreta2026'
    );

    const parsed = parseAndValidateFielCredentials({
      cerBase64: creds.cerBase64,
      keyBase64: creds.keyBase64,
      passphrase: 'FielSecreta2026',
      fallbackRfc: 'SLO2204159A1',
      fallbackNombre: 'SOLUCIONES LOGISTICAS DEL NORTE SA DE CV'
    });
    expect(parsed.rfcTitular).toBe('SLO2204159A1');
    expect(parsed.numeroSerieCertificado.length).toBeGreaterThanOrEqual(8);

    // Rejects wrong password
    expect(() =>
      parseAndValidateFielCredentials({
        cerBase64: creds.cerBase64,
        keyBase64: creds.keyBase64,
        passphrase: 'ClaveIncorrecta',
        fallbackRfc: 'SLO2204159A1',
        fallbackNombre: 'SOLUCIONES LOGISTICAS DEL NORTE SA DE CV'
      })
    ).toThrow(/contraseña de la clave privada/i);

    // Builds WS-Security Autentica SOAP XML with XML-DSig RSA-SHA1 signature
    const autenticaSoap = buildSatAutenticaSoapXml(parsed);
    expect(autenticaSoap.soapXml).toContain('<s:Envelope');
    expect(autenticaSoap.digestValue.length).toBeGreaterThan(0);
    expect(autenticaSoap.signatureValue.length).toBeGreaterThan(0);
    expect(autenticaSoap.soapXml).toContain(creds.cerBase64);

    // Builds SolicitaDescargaRecibidos SOAP v1.5 envelope signed with e.firma
    const solicitaSoap = buildSatSolicitaDescargaSoapXml({
      rfcSolicitante: parsed.rfcTitular,
      tipoSolicitud: 'RECIBIDOS',
      fechaInicial: '2026-10-01',
      fechaFinal: '2026-10-31',
      certificateBase64: parsed.certificateBase64,
      privateKeyPem: parsed.privateKeyPem
    });
    expect(solicitaSoap.soapXml).toContain('SolicitaDescargaRecibidos');
    expect(solicitaSoap.soapXml).toContain('RfcReceptor="SLO2204159A1"');
    expect(solicitaSoap.signatureValue.length).toBeGreaterThan(0);
  });
});
