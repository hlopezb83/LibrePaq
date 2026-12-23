import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'bun:test';
import { isValidCronSecret } from '../supabase/functions/_shared/admin-edge-auth';
import { runCronEnqueueAutoSync } from '../supabase/functions/sat-soap-sync/auto-sync-scheduler';
import { sweepDueSatCompanies } from '../supabase/functions/sat-soap-sync/handlers';
import { extractSatPaqueteBase64 } from '../supabase/functions/sat-soap-sync/package-ingest';
import {
  getSatAuthToken,
  parseSatSolicitaXmlResponse,
  type SupabaseClient
} from '../supabase/functions/sat-soap-sync/sat-client';
import { parseSatVerificaXmlResponse } from '../supabase/functions/sat-soap-sync/verifica-outcome';
import { verifyCfdiBatch } from '../supabase/functions/sat-status-verify/cfdi-status-service';
import {
  extractXmlTagValue,
  parseSatStatusSoapResponse
} from '../supabase/functions/sat-status-verify/verify-helpers';
import { maskEmailValue, maskEmailsInMetadata } from '../supabase/functions/workspace-invites/handlers';

const ROOT = process.cwd();
const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function listTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listTsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('Ola 3 Edge Modularization, fast-xml-parser SOAP & Shared Security', () => {
  test('every .ts file under supabase/functions/ is <= 350 lines and fiel-crypto has no any', () => {
    const edgeFiles = listTsFiles(path.join(ROOT, 'supabase', 'functions'));
    expect(edgeFiles.length).toBeGreaterThan(20);
    const overLimit = edgeFiles
      .map((f) => ({ file: path.relative(ROOT, f), lines: fs.readFileSync(f, 'utf8').split('\n').length }))
      .filter((item) => item.lines > 350);
    expect(overLimit).toEqual([]);

    const fielCryptoSrc = fs.readFileSync(path.join(ROOT, 'supabase/functions/sat-soap-sync/fiel-crypto.ts'), 'utf8');
    expect(fielCryptoSrc).not.toMatch(/let\s+forge\s*:\s*any/);
    expect(fielCryptoSrc).not.toContain('no-explicit-any');
  });

  test('fast-xml-parser handles namespace prefixes, XML entities, i:nil="true", and SOAP Faults in sat-status-verify', async () => {
    const soapWithNilAndEntities = `<?xml version="1.0" encoding="utf-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
  <soapenv:Body>
    <ns1:ConsultaResponse xmlns:ns1="http://tempuri.org/">
      <ns1:ConsultaResult xmlns:b="http://schemas.datacontract.org/2004/07/Sat.Cfdi.Negocio.ConsultaCfdi.Servicio">
        <b:CodigoEstatus>S - Comprobante obtenido &amp; validado</b:CodigoEstatus>
        <b:EsCancelable>Cancelable con aceptaci&#243;n</b:EsCancelable>
        <b:Estado>Vigente</b:Estado>
        <b:EstatusCancelacion i:nil="true"/>
        <b:ValidacionEFOS>200</b:ValidacionEFOS>
      </ns1:ConsultaResult>
    </ns1:ConsultaResponse>
  </soapenv:Body>
</soapenv:Envelope>`;

    expect(extractXmlTagValue(soapWithNilAndEntities, 'Estado')).toBe('Vigente');
    expect(extractXmlTagValue(soapWithNilAndEntities, 'EstatusCancelacion')).toBeNull();
    expect(extractXmlTagValue(soapWithNilAndEntities, 'CodigoEstatus')).toBe('S - Comprobante obtenido & validado');
    expect(extractXmlTagValue(soapWithNilAndEntities, 'EsCancelable')).toBe('Cancelable con aceptación');

    const parsedFault = parseSatStatusSoapResponse(
      `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
        <s:Body><s:Fault><faultcode>s:Server</faultcode><faultstring>Servicio SAT &quot;ocupado&quot;</faultstring></s:Fault></s:Body>
      </s:Envelope>`
    );
    expect(parsedFault.fault).toEqual({ code: 's:Server', message: 'Servicio SAT "ocupado"' });

    const updates: unknown[] = [];
    const mockSb = {
      rpc: async () => ({data:'manual',error:null}),
      from(table: string) {
        const b = {
          select: () => b,
          eq: () => b,
          in: () => b,
          update: (v: unknown) => {
            updates.push({ table, v });
            return b;
          },
          then: (resolve: (r: { data: unknown[]; error: null }) => void) =>
            resolve({
              data:
                table === 'cfdi_documents'
                  ? [
                      {
                        id: 'cfdi-1',
                        uuid: '11111111-1111-4111-8111-111111111111',
                        status_sat: 'VIGENTE',
                        poliza_id: null,
                        emisor_rfc: 'AAA010101AAA',
                        receptor_rfc: 'BBB010101BBB',
                        total: 116,
                        xml_raw: null,
                        tipo_comprobante: 'I',
                        fecha: '2026-05-01T12:00:00Z',
                        fecha_pago: null
                      }
                    ]
                  : [],
              error: null
            })
        };
        return b;
      }
    } as unknown as Parameters<typeof verifyCfdiBatch>[0];

    globalThis.fetch = (async () =>
      new Response(
        '<s:Envelope><s:Body><s:Fault><faultcode>a:Auth</faultcode><faultstring>Token invalido</faultstring></s:Fault></s:Body></s:Envelope>',
        { status: 200 }
      )) as unknown as typeof fetch;

    const batchRes = await verifyCfdiBatch(mockSb, { companyId: 'comp-1', items: [{ cfdiId: 'cfdi-1' }] });
    expect(batchRes.ok).toBe(true);
    if (batchRes.ok) {
      expect(batchRes.results[0]?.ok).toBe(false);
      expect(batchRes.results[0]?.codigoEstatus).toBe('a:Auth');
      expect(batchRes.results[0]?.error).toContain('Token invalido');
    }
    expect(updates).toHaveLength(0);
  });

  test('fast-xml-parser decodes sat-soap-sync Solicita, Verifica, Paquete, and Autentica SOAP payloads', async () => {
    const solParsed = parseSatSolicitaXmlResponse(
      `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
        <s:Body>
          <des:SolicitaDescargaEmitidosResponse xmlns:des="http://DescargaMasivaTerceros.sat.gob.mx">
            <des:SolicitaDescargaEmitidosResult IdSolicitud="abc-123" CodEstatus="5000" Mensaje="Solicitud &amp; aceptada"/>
          </des:SolicitaDescargaEmitidosResponse>
        </s:Body>
      </s:Envelope>`
    );
    expect(solParsed).toEqual({
      idSolicitud: 'abc-123',
      codEstatus: '5000',
      mensaje: 'Solicitud & aceptada',
      fault: null
    });

    const verParsed = parseSatVerificaXmlResponse(
      `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
        <s:Body>
          <ns:VerificaSolicitudDescargaResponse xmlns:ns="http://DescargaMasivaTerceros.sat.gob.mx">
            <ns:VerificaSolicitudDescargaResult EstadoSolicitud="3" NumeroCFDIs="12" CodEstatus="5000" CodigoEstadoSolicitud="5000" Mensaje="OK &lt;ready&gt;">
              <ns:IdsPaquetes>PKG_A</ns:IdsPaquetes>
              <ns:IdsPaquetes i:nil="true"/>
              <ns:IdsPaquetes>PKG_B</ns:IdsPaquetes>
            </ns:VerificaSolicitudDescargaResult>
          </ns:VerificaSolicitudDescargaResponse>
        </s:Body>
      </s:Envelope>`
    );
    expect(verParsed.faultDetected).toBe(false);
    expect(verParsed.estadoSol).toBe('3');
    expect(verParsed.numCfdis).toBe(12);
    expect(verParsed.satMsg).toBe('OK <ready>');
    expect(verParsed.idsPaquetes).toEqual(['PKG_A', 'PKG_B']);

    expect(extractSatPaqueteBase64('<s:Envelope><s:Body><des:Paquete>  UEsDBBQ=  </des:Paquete></s:Body></s:Envelope>')).toBe('UEsDBBQ=');
    expect(extractSatPaqueteBase64('<s:Envelope><s:Body><des:Paquete i:nil="true"/></s:Body></s:Envelope>')).toBeNull();
    expect(extractSatPaqueteBase64('<s:Envelope><s:Body><s:Fault><faultstring>bad</faultstring></s:Fault></s:Body></s:Envelope>')).toBeNull();

    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    globalThis.fetch = (async () =>
      new Response('<s:Envelope><s:Body><tns:AutenticaResult>TOKEN_XYZ</tns:AutenticaResult></s:Body></s:Envelope>', {
        status: 200
      })) as unknown as typeof fetch;
    expect(await getSatAuthToken(Buffer.from('CERT').toString('base64'), pem)).toBe('TOKEN_XYZ');

    globalThis.fetch = (async () =>
      new Response('<s:Envelope><s:Body><s:Fault><faultcode>s:Client</faultcode></s:Fault></s:Body></s:Envelope>', {
        status: 200
      })) as unknown as typeof fetch;
    await expect(getSatAuthToken(Buffer.from('CERT').toString('base64'), pem)).rejects.toThrow(/s:Client/);
  });

  test('auto-sync-scheduler and cron-sweep call typed services directly without Response.json()', async () => {
    const schedulerSrc = fs.readFileSync(path.join(ROOT, 'supabase/functions/sat-soap-sync/auto-sync-scheduler.ts'), 'utf8');
    const handlersSrc = fs.readFileSync(path.join(ROOT, 'supabase/functions/sat-soap-sync/handlers.ts'), 'utf8');
    expect(schedulerSrc).not.toContain('res.json(');
    expect(schedulerSrc).toContain('requestSatDownload(');
    expect(handlersSrc).not.toContain('res.json(');
    expect(handlersSrc).toContain('verifySatDownloads(');

    const mockSb = {
      from: () => {
        const b = {
          select: () => b,
          update: () => b,
          eq: () => b,
          in: () => b,
          lt: () => b,
          gt: () => b,
          or: () => b,
          order: () => b,
          limit: () => b,
          then: (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: [], error: null })
        };
        return b;
      }
    } as unknown as SupabaseClient;

    const autoOut = await runCronEnqueueAutoSync(mockSb, 5);
    expect(autoOut).toEqual({ ok: true, status: 200, data: { checked: 0, enqueued: 0, skipped: 0, paused: 0 } });

    const sweepOut = await sweepDueSatCompanies(mockSb, 5);
    expect(sweepOut).toEqual({ ok: true, status: 200, sweptCompanies: 0, summaries: [] });
  });

  test('shared CORS, constant-time cron auth, and workspace-invites email PII masking', () => {
    expect(isValidCronSecret('', '')).toBe(false);
    expect(isValidCronSecret('abc', 'abcd')).toBe(false);
    expect(isValidCronSecret('secret-1', 'secret-2')).toBe(false);
    expect(isValidCronSecret('super-secret-cron', 'super-secret-cron')).toBe(true);

    for (const rel of [
      'supabase/functions/extract-csf/index.ts',
      'supabase/functions/extract-bank-statement/index.ts',
      'supabase/functions/sat-soap-sync/sat-client.ts',
      'supabase/functions/sat-soap-sync/index.ts',
      'supabase/functions/admin-health-monitor/index.ts'
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(src).toContain('../_shared/admin-edge-auth.ts');
      expect(src).not.toContain('ALLOWED_ORIGINS');
      expect(src).not.toContain('function isValidCronSecret');
    }

    expect(maskEmailValue('contador@despacho.mx')).toBe('c***@d***.mx');
    expect(maskEmailsInMetadata({ actorEmail: 'ana@empresa.com', note: 'De ana@empresa.com' })).toEqual({
      actorEmail: 'a***@e***.com',
      note: 'De a***@e***.com'
    });
  });
});
