import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as fflate from 'fflate';
import { QueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { db } from '../src/server/connection';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { saveFielCredentialsForCompany } from '../src/server/repositories/fiel-credentials.repo';
import { generateTestFielCredentials } from '../src/server/sat-soap';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import {
  executeSatSoapMassiveDownload,
  getSatDownloadRequests,
  verifyCfdiStatusViaSatSoap
} from '../src/server/repositories/sat-soap-download.service';
import { AccountingInvariantError } from '../src/shared/accounting-engine';
import { validateCfdi40CrossChecks } from '../src/shared/catalogs/sat-cfdi40-validation';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';
import { handleVerificaDescarga } from '../supabase/functions/sat-soap-sync/handlers';
import type { SupabaseClient as EdgeSupabaseClient } from '../supabase/functions/sat-soap-sync/sat-client';
import { insertForeignNoCfdiWithClient } from '../src/lib/supabase/supabase-cfdi-mappers';
import { reverseCancelledCfdiPolizas } from '../src/views/cfdi/reverseCancelledCfdiPoliza';
import type { Poliza } from '../src/shared/types';
import { encryptPrivateKeyIfConfigured } from '../supabase/functions/sat-soap-sync/crypto-helpers';
import { generateKeyPairSync } from 'node:crypto';

const createdCompanyIds: string[] = [];
const realFetch = globalThis.fetch;
const origFielKey = process.env.FIEL_ENCRYPTION_KEY;
const origAllowTestFiel = process.env.ALLOW_SAT_TEST_FIEL;

afterEach(() => {
  globalThis.fetch = realFetch;
  if (origFielKey === undefined) delete process.env.FIEL_ENCRYPTION_KEY;
  else process.env.FIEL_ENCRYPTION_KEY = origFielKey;
  if (origAllowTestFiel === undefined) delete process.env.ALLOW_SAT_TEST_FIEL;
  else process.env.ALLOW_SAT_TEST_FIEL = origAllowTestFiel;
  while (createdCompanyIds.length > 0) {
    const cid = createdCompanyIds.pop();
    if (cid) deleteCompanyRecord(cid);
  }
});

describe('Ronda 28 Ola 3 — SAT Ops, XML Parsers, Cron Worker, Foreign CFDI y Reversión Parcial', () => {
  test('1. [CR-06 Opción A] SOAPAction sin .sat., SAT_LIVE en empresa no-demo lanza SAT_LIVE_REQUIRES_CLOUD sin insertar registro, y DEMO transmite con header correcto', async () => {
    const serviceSrc = readFileSync(
      resolve(process.cwd(), 'src/server/repositories/sat-soap-download.service.ts'),
      'utf8'
    );
    expect(serviceSrc).toContain('http://DescargaMasivaTerceros.gob.mx/IAutenticacion/Autentica');
    expect(serviceSrc).not.toContain('http://DescargaMasivaTerceros.sat.gob.mx/IAutenticacion/Autentica');

    process.env.FIEL_ENCRYPTION_KEY = 'r28-cr06-test-key';
    process.env.ALLOW_SAT_TEST_FIEL = 'true';
    const localComp = createCompanyRecord({
      name: 'Comercializadora Local R28 SA',
      rfc: 'CLR280101AA1',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10
    });
    createdCompanyIds.push(localComp.id);
    const fielLocal = generateTestFielCredentials(localComp.rfc, localComp.name, 'Pass1234');
    saveFielCredentialsForCompany(localComp.id, {
      cerBase64: fielLocal.cerBase64,
      keyBase64: fielLocal.keyBase64,
      passphrase: 'Pass1234'
    });

    let capturedErr: unknown = null;
    try {
      await executeSatSoapMassiveDownload(localComp.id, {
        tipoSolicitud: 'RECIBIDOS',
        fechaInicial: '2026-10-01',
        fechaFinal: '2026-10-15',
        modoEjecucion: 'SAT_LIVE'
      });
    } catch (err) {
      capturedErr = err;
    }
    expect(capturedErr).toBeInstanceOf(AccountingInvariantError);
    expect((capturedErr as AccountingInvariantError).code).toBe('SAT_LIVE_REQUIRES_CLOUD');
    expect((capturedErr as Error).message).toContain('entorno Cloud');
    expect(getSatDownloadRequests(localComp.id)).toHaveLength(0);

    // Empresa DEMO sí permite SAT_LIVE local y usa el SOAPAction corregido
    const demoComp = createCompanyRecord({
      name: '[DEMO] Operadora R28',
      rfc: 'CEJ2106158A0',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10
    });
    createdCompanyIds.push(demoComp.id);
    const fielDemo = generateTestFielCredentials(demoComp.rfc, demoComp.name, 'Pass1234');
    saveFielCredentialsForCompany(demoComp.id, {
      cerBase64: fielDemo.cerBase64,
      keyBase64: fielDemo.keyBase64,
      passphrase: 'Pass1234'
    });

    const soapActions: string[] = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.SOAPAction) soapActions.push(headers.SOAPAction);
      return new Response('<s:Envelope><AutenticaResult>OK</AutenticaResult></s:Envelope>', { status: 200 });
    }) as unknown as typeof fetch;

    const demoRes = await executeSatSoapMassiveDownload(demoComp.id, {
      tipoSolicitud: 'RECIBIDOS',
      fechaInicial: '2026-10-01',
      fechaFinal: '2026-10-15',
      modoEjecucion: 'SAT_LIVE'
    });
    expect(soapActions).toEqual(['http://DescargaMasivaTerceros.gob.mx/IAutenticacion/Autentica']);
    expect(demoRes.requestRecord.estadoSolicitud).toBe('TERMINADA');
  });

  test('2. [AL-11 local] verifyCfdiStatusViaSatSoap actualiza status_sat, validacion_efos, es_cancelable y estatus_cancelacion aun con periodo bloqueado', async () => {
    const comp = createCompanyRecord({
      name: 'Lock Verify R28 SA',
      rfc: 'LVR280101AA1',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 4
    });
    createdCompanyIds.push(comp.id);
    const cfdiId = `cfdi_r28_lock_${crypto.randomUUID().slice(0, 8)}`;
    const uuid = `AAAAAAAA-2828-4111-8111-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
    db.prepare(
      `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, xml_raw)
       VALUES (?, ?, ?, '2026-04-10', 'I', 'EMITIDO', 'A', '1', ?, 'Emisor', 'BBB010101BBB', 'Receptor', 'Serv', '80101500', 'MXN', 1, 100, 0, 16, 0, 0, 116, 'PUE', '03', 'G03', 'VIGENTE', '<cfdi:Comprobante TipoDeComprobante="I" Total="116.00"/>')`
    ).run(cfdiId, comp.id, uuid, comp.rfc);

    setPeriodLock(comp.id, 2026, 4, true, 'Mes cerrado');
    globalThis.fetch = (async () =>
      new Response(
        `<s:Envelope><s:Body><ConsultaResponse><ConsultaResult><a:CodigoEstatus>S</a:CodigoEstatus><a:EsCancelable>Cancelable con aceptación</a:EsCancelable><a:Estado>Cancelado</a:Estado><a:EstatusCancelacion>Cancelado con aceptación</a:EstatusCancelacion><a:ValidacionEFOS>100</a:ValidacionEFOS></ConsultaResult></ConsultaResponse></s:Body></s:Envelope>`,
        { status: 200 }
      )) as unknown as typeof fetch;

    const res = await verifyCfdiStatusViaSatSoap(cfdiId);
    expect(res.modoConsulta).toBe('SAT_LIVE');

    const row = db
      .query('SELECT status_sat, validacion_efos, es_cancelable, estatus_cancelacion FROM cfdi_documents WHERE id = ?')
      .get(cfdiId) as {
      status_sat: string;
      validacion_efos: string;
      es_cancelable: string;
      estatus_cancelacion: string;
    };
    expect(row.status_sat).toBe('CANCELADO');
    expect(row.validacion_efos).toBe('100_PRESUNTO_O_DEFINITIVO_69B');
    expect(row.es_cancelable).toBe('Cancelable con aceptación');
    expect(row.estatus_cancelacion).toBe('Cancelado con aceptación');
  });

  test('3. [AL-07] validateCfdi40CrossChecks omite PPD_REQUIRES_FORMA_99 y FORMA_99_WITH_PUE para tipos N, T y P pero los conserva para I y E', () => {
    for (const tipo of ['N', 't', ' p '] as const) {
      const wPue99 = validateCfdi40CrossChecks({
        tipoComprobante: tipo,
        metodoPago: 'PUE',
        formaPago: '99'
      });
      expect(wPue99.some((w) => w.code === 'FORMA_99_WITH_PUE')).toBe(false);

      const wPpd03 = validateCfdi40CrossChecks({
        tipoComprobante: tipo,
        metodoPago: 'PPD',
        formaPago: '03'
      });
      expect(wPpd03.some((w) => w.code === 'PPD_REQUIRES_FORMA_99')).toBe(false);
    }

    for (const tipo of ['I', 'E'] as const) {
      expect(
        validateCfdi40CrossChecks({ tipoComprobante: tipo, metodoPago: 'PUE', formaPago: '99' }).some(
          (w) => w.code === 'FORMA_99_WITH_PUE'
        )
      ).toBe(true);
      expect(
        validateCfdi40CrossChecks({ tipoComprobante: tipo, metodoPago: 'PPD', formaPago: '03' }).some(
          (w) => w.code === 'PPD_REQUIRES_FORMA_99'
        )
      ).toBe(true);
    }
  });

  test('4. [AL-08 + AL-09 + AL-04] Parsers XML: IEPS Cuota usa netImp, REP 2.0 mixto suma baseExento+exentoDrFallback y ObjetoImp 04 va a baseExento', () => {
    // AL-08: Concepto solo con IEPS Cuota (Base en litros = 50, Importe monetario neto = 2500 - 100 = 2400)
    const iepsCuotaXml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-12T10:00:00" TipoDeComprobante="I" SubTotal="3500.00" Descuento="100.00" Total="3745.00" Moneda="MXN" MetodoPago="PUE">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Receptor" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="50111500" Cantidad="1" ClaveUnidad="H87" Descripcion="Gravado 16" ValorUnitario="1000.00" Importe="1000.00" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160.00"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
    <cfdi:Concepto ClaveProdServ="15101514" Cantidad="50" ClaveUnidad="LTR" Descripcion="Combustible IEPS Cuota" ValorUnitario="50.00" Importe="2500.00" Descuento="100.00" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="50.000000" Impuesto="003" TipoFactor="Cuota" TasaOCuota="3.700000" Importe="185.00"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="345.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160.00"/>
      <cfdi:Traslado Base="50.000000" Impuesto="003" TipoFactor="Cuota" TasaOCuota="3.700000" Importe="185.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="IEPS-CUOTA-28" FechaTimbrado="2026-10-12T10:01:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;

    const iepsXml = parseCfdiXmlString(iepsCuotaXml);
    const iepsFull = parseCfdiFull(iepsCuotaXml)!;
    expect(iepsXml.taxBreakdown?.baseExento).toBe(2400);
    expect(iepsFull.taxBreakdown?.baseExento).toBe(2400);
    expect(iepsXml.taxBreakdown?.ieps).toBe(185);
    expect(iepsFull.taxBreakdown?.ieps).toBe(185);

    // AL-09 + AL-04: REP 2.0 mixto con TotalTrasladosBaseIVAExento + DR ObjetoImpDR="03" + DR ObjetoImpDR="04" + DR ObjetoImpDR="01"
    const repMixtoXml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-20T10:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="EMISOR" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="RECEPTOR" UsoCFDI="CP01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Totales TotalTrasladosBaseIVA16="1000.00" TotalTrasladosImpuestoIVA16="160.00" TotalTrasladosBaseIVAExento="500.00" MontoTotalPagos="2360.00"/>
      <pago20:Pago FechaPago="2026-10-20T11:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="2360.00">
        <pago20:DoctoRelacionado IdDocumento="DOC-16-EX" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="1660.00" ImpPagado="1660.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02"/>
        <pago20:DoctoRelacionado IdDocumento="DOC-03" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="300.00" ImpPagado="300.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="03"/>
        <pago20:DoctoRelacionado IdDocumento="DOC-04" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="250.00" ImpPagado="250.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="04"/>
        <pago20:DoctoRelacionado IdDocumento="DOC-01" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="150.00" ImpPagado="150.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="01"/>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital UUID="REP-MIXTO-AL09-04" FechaTimbrado="2026-10-20T11:05:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const repXml = parseCfdiXmlString(repMixtoXml);
    const repFull = parseCfdiFull(repMixtoXml)!;
    // Totales@TotalTrasladosBaseIVAExento=500 ya cubre Exento (no duplica con exentoDrFallback); baseNoObjeto = 150 (ObjetoImpDR=01)
    expect(repXml.taxBreakdown?.baseExento).toBe(500);
    expect(repXml.taxBreakdown?.baseNoObjeto).toBe(150);
    expect(repXml.subtotal).toBe(1650);
    expect(repFull.taxBreakdown?.baseExento).toBe(500);
    expect(repFull.taxBreakdown?.baseNoObjeto).toBe(150);
    expect(repFull.subtotal).toBe(1650);

    // AL-04 en CFDI estándar: ObjetoImp="04" -> baseExento; ObjetoImp="01" -> baseNoObjeto
    const std04Xml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-12T10:00:00" TipoDeComprobante="I" SubTotal="700.00" Total="700.00" Moneda="MXN" MetodoPago="PUE">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Receptor" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="85121600" Cantidad="1" ClaveUnidad="E48" Descripcion="No objeto 01" ValorUnitario="200.00" Importe="200.00" ObjetoImp="01"/>
    <cfdi:Concepto ClaveProdServ="85121600" Cantidad="1" ClaveUnidad="E48" Descripcion="No obligado 04" ValorUnitario="300.00" Importe="300.00" ObjetoImp="04"/>
    <cfdi:Concepto ClaveProdServ="85121600" Cantidad="1" ClaveUnidad="E48" Descripcion="Exento 03" ValorUnitario="200.00" Importe="200.00" ObjetoImp="03"/>
  </cfdi:Conceptos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="STD-OBJ-04-VS-01" FechaTimbrado="2026-10-12T10:01:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;

    const pStdXml = parseCfdiXmlString(std04Xml);
    const pStdFull = parseCfdiFull(std04Xml)!;
    expect(pStdXml.taxBreakdown?.baseNoObjeto).toBe(200);
    expect(pStdXml.taxBreakdown?.baseExento).toBe(500);
    expect(pStdFull.taxBreakdown?.baseNoObjeto).toBe(200);
    expect(pStdFull.taxBreakdown?.baseExento).toBe(500);
  });

  test('5. [AL-10] sat-soap-sync: NumeroCFDIs=0 marca TERMINADA sin descargar; parseCfdiFull exige TimbreFiscalDigital; ZIP > 2500 XML marca PARCIAL', async () => {
    // 5a) parseCfdiFull exige TimbreFiscalDigital (devuelve null sin timbre); parseCfdiXmlString lanza CFDI_NOT_STAMPED
    const unstampedXml = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Fecha="2026-10-15T12:00:00" TipoDeComprobante="I" SubTotal="100" Total="116"><cfdi:Emisor Rfc="AAA010101AAA"/><cfdi:Receptor Rfc="BBB010101BBB"/></cfdi:Comprobante>`;
    expect(parseCfdiFull(unstampedXml)).toBeNull();
    expect(() => parseCfdiXmlString(unstampedXml, { requireStamp: true })).toThrow(/CFDI_NOT_STAMPED/);

    process.env.FIEL_ENCRYPTION_KEY = 'r28-cron-al10-key';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const encPem = await encryptPrivateKeyIfConfigured(privPem);

    const makeMockDb = (reqs: Array<Record<string, unknown>>) => {
      const updates: Array<{ table: string; values: Record<string, unknown> }> = [];
      const tables: Record<string, Array<Record<string, unknown>>> = {
        sat_download_requests: reqs,
        fiel_credentials: [
          { company_id: 'cmp-r28', cer_base64: Buffer.from('CERT').toString('base64'), private_key_pem: encPem, rfc_titular: 'OPE280101AA1' }
        ],
        companies: [{ id: 'cmp-r28', rfc: 'OPE280101AA1', name: 'Operadora R28 SA' }],
        cfdi_documents: [],
        period_locks: [],
        workspace_quotas: []
      };
      const client = {
        from(table: string) {
          const filters: Array<[string, unknown]> = [];
          let mode: 'select' | 'update' | 'upsert' = 'select';
          let updateValues: Record<string, unknown> = {};
          let upsertRows: Array<Record<string, unknown>> = [];
          const apply = () =>
            (tables[table] || []).filter((r) =>
              filters.every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v))
            );
          const builder = {
            select() { return builder; },
            update(v: Record<string, unknown>) { mode = 'update'; updateValues = v; return builder; },
            upsert(rows: Array<Record<string, unknown>>) { mode = 'upsert'; upsertRows = rows; return builder; },
            eq(k: string, v: unknown) { filters.push([k, v]); return builder; },
            in(k: string, v: unknown[]) { filters.push([k, v]); return builder; },
            gte() { return builder; },
            lte() { return builder; },
            gt() { return builder; },
            order() { return builder; },
            limit() { return builder; },
            maybeSingle() { return Promise.resolve({ data: apply()[0] ?? null, error: null }); },
            then(res: (v: { data: unknown; count?: number; error: null }) => unknown) {
              if (mode === 'update') {
                updates.push({ table, values: updateValues });
                return Promise.resolve({ data: [], error: null }).then(res);
              }
              if (mode === 'upsert') {
                return Promise.resolve({ data: upsertRows.map((r) => ({ id: r.id })), error: null }).then(res);
              }
              const rows = apply();
              return Promise.resolve({ data: rows, count: rows.length, error: null }).then(res);
            }
          };
          return builder;
        },
        async rpc(fn: string) {
          if (fn === 'claim_sat_download_requests_atomic') {
            return {
              data: tables.sat_download_requests!.map((r) => ({
                id: r.id,
                id_solicitud_sat: r.id_solicitud_sat,
                cfdis_descargados: r.cfdis_descargados ?? 0
              })),
              error: null
            };
          }
          return { data: null, error: { code: 'PGRST202', message: 'not found' } };
        }
      } as unknown as EdgeSupabaseClient;
      return { client, updates };
    };

    // 5b) NumeroCFDIs="0" -> TERMINADA inmediato sin llamar DescargaMasivaService
    const dbZero = makeMockDb([
      { id: 'req-zero', company_id: 'cmp-r28', id_solicitud_sat: 'SOL-ZERO-01', estado_solicitud: 'ACEPTADA', cfdis_descargados: 0 }
    ]);
    let descargaCalls = 0;
    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes('Autenticacion.svc')) return new Response('<s:Envelope><AutenticaResult>T</AutenticaResult></s:Envelope>', { status: 200 });
      if (u.includes('VerificaSolicitudDescargaService.svc')) {
        return new Response('<s:Envelope><VerificaSolicitudDescargaResult EstadoSolicitud="3" CodEstatus="5000" NumeroCFDIs="0"/></s:Envelope>', { status: 200 });
      }
      if (u.includes('DescargaMasivaService.svc')) {
        descargaCalls++;
        return new Response('', { status: 500 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    await handleVerificaDescarga(dbZero.client, { action: 'verifica-descarga', companyId: 'cmp-r28' }, {});
    expect(descargaCalls).toBe(0);
    const zeroUpd = dbZero.updates.find((u) => u.table === 'sat_download_requests');
    expect(zeroUpd?.values.estado_solicitud).toBe('TERMINADA');
    expect(zeroUpd?.values.cfdis_descargados).toBe(0);
    expect(zeroUpd?.values.sync_locked_until).toBeNull();

    // 5c) ZIP con > 2500 entradas XML -> truncatedAtLimit marca PARCIAL
    const zipFiles: Record<string, Uint8Array> = {};
    const validXmlBytes = new TextEncoder().encode(
      `<?xml version="1.0" encoding="utf-8"?><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-15T12:00:00" TipoDeComprobante="I" SubTotal="100" Total="116" Moneda="MXN"><cfdi:Emisor Rfc="OPE280101AA1" Nombre="Emisor"/><cfdi:Receptor Rfc="CLI010101AA1" Nombre="Cliente"/><cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="Serv" ValorUnitario="100" Importe="100"/></cfdi:Conceptos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="CFDI-TRUNC-1" FechaTimbrado="2026-10-15T12:01:00"/></cfdi:Complemento></cfdi:Comprobante>`
    );
    zipFiles['0001.xml'] = validXmlBytes;
    const emptyBytes = new Uint8Array(0);
    for (let i = 2; i <= 2505; i++) {
      zipFiles[`pad_${i}.xml`] = emptyBytes;
    }
    const bigZipB64 = Buffer.from(fflate.zipSync(zipFiles, { level: 0 })).toString('base64');
    const dbTrunc = makeMockDb([
      { id: 'req-trunc', company_id: 'cmp-r28', id_solicitud_sat: 'SOL-TRUNC-01', estado_solicitud: 'ACEPTADA', cfdis_descargados: 0 }
    ]);
    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes('Autenticacion.svc')) return new Response('<s:Envelope><AutenticaResult>T</AutenticaResult></s:Envelope>', { status: 200 });
      if (u.includes('VerificaSolicitudDescargaService.svc')) {
        return new Response('<s:Envelope><VerificaSolicitudDescargaResult EstadoSolicitud="3" CodEstatus="5000" NumeroCFDIs="2505"><IdsPaquetes>PAQ-TRUNC</IdsPaquetes></VerificaSolicitudDescargaResult></s:Envelope>', { status: 200 });
      }
      if (u.includes('DescargaMasivaService.svc')) {
        return new Response(`<s:Envelope><Paquete>${bigZipB64}</Paquete></s:Envelope>`, { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    await handleVerificaDescarga(dbTrunc.client, { action: 'verifica-descarga', companyId: 'cmp-r28' }, {});
    const truncUpd = dbTrunc.updates.find((u) => u.table === 'sat_download_requests' && u.values.estado_solicitud);
    expect(truncUpd?.values.estado_solicitud).toBe('PARCIAL');
    expect(truncUpd?.values.sync_locked_until).toBeNull();
  });

  test('6. [AL-11 Supabase] insertForeignNoCfdiWithClient valida assertSupabasePeriodOpen y lanza DUPLICATE_CFDI_UUID si el UUID determinista ya existe', async () => {
    const makeForeignClient = (opts: { periodLocked: boolean; existingUuids: Set<string> }) => {
      const inserted: Array<Record<string, unknown>> = [];
      const client = {
        from(table: string) {
          const filters: Record<string, unknown> = {};
          let mode: 'select' | 'insert' = 'select';
          let insertRow: Record<string, unknown> = {};
          const builder = {
            select() { return builder; },
            insert(row: Record<string, unknown>) {
              mode = 'insert';
              insertRow = row;
              if (table === 'cfdi_documents') inserted.push(row);
              return builder;
            },
            eq(k: string, v: unknown) { filters[k] = v; return builder; },
            async maybeSingle() {
              if (table === 'period_locks') {
                return { data: { is_locked: opts.periodLocked }, error: null };
              }
              if (table === 'cfdi_documents') {
                const uuid = String(filters.uuid || '');
                return { data: opts.existingUuids.has(uuid) ? { id: 'cfdi_existing' } : null, error: null };
              }
              return { data: null, error: null };
            },
            async single() {
              if (mode === 'insert') {
                return {
                  data: { ...insertRow, poliza_id: null, status_sat: 'VIGENTE', is_foreign_no_cfdi: true },
                  error: null
                };
              }
              return { data: null, error: null };
            }
          };
          return builder;
        }
      } as unknown as SupabaseClient;
      return { client, inserted };
    };

    const payload = {
      companyId: 'comp-r28',
      isForeignNoCfdi: true as const,
      mode: 'EXTRANJERO' as const,
      counterpartyName: 'AWS Inc',
      conceptoPrincipal: 'Cloud hosting',
      moneda: 'USD',
      tipoCambio: 20,
      subtotal: 120,
      fecha: '2026-10-15'
    };

    // 6a) Periodo bloqueado rechaza antes de insertar
    const lockedMock = makeForeignClient({ periodLocked: true, existingUuids: new Set() });
    await expect(
      insertForeignNoCfdiWithClient(lockedMock.client, payload, { rfc: 'EMP010101AAA', name: 'Empresa' })
    ).rejects.toThrow(/CERRADO con candado fiscal/);
    expect(lockedMock.inserted).toHaveLength(0);

    // 6b) Primer insert funciona y segundo detecta DUPLICATE_CFDI_UUID
    const existing = new Set<string>();
    const openMock = makeForeignClient({ periodLocked: false, existingUuids: existing });
    const first = await insertForeignNoCfdiWithClient(openMock.client, payload, { rfc: 'EMP010101AAA', name: 'Empresa' });
    expect(first.uuid.startsWith('EXT-20261015-')).toBe(true);
    existing.add(first.uuid);

    await expect(
      insertForeignNoCfdiWithClient(openMock.client, payload, { rfc: 'EMP010101AAA', name: 'Empresa' })
    ).rejects.toThrow(/DUPLICATE_CFDI_UUID/);
  });

  test('7. [AL-12] reverseCancelledCfdiPolizas soporta reversión parcial cuadrada en póliza concentrada y AddCfdiView respeta blockedConcentratedCount', async () => {
    const polConcentrada: Poliza = {
      id: 'pol-conc-r28',
      companyId: 'comp-r28',
      tipo: 'DIARIO',
      folio: 15,
      fecha: '2026-10-10',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'Póliza concentrada Octubre',
      totalCargos: 300,
      totalAbonos: 300,
      cfdiUuid: 'UUID-CANC-1',
      cfdiUuids: ['UUID-CANC-1', 'UUID-VIG-2'],
      origin: 'ADD_AUTO',
      isBalanced: true,
      createdAt: '2026-10-10T00:00:00Z',
      movements: [
        { id: 'm1', polizaId: 'pol-conc-r28', accountId: 'a1', accountCode: '601-01-001', accountName: 'Gasto', referencia: 'F-1', concepto: 'Gasto 1', cargo: 100, abono: 0, cfdiUuid: 'UUID-CANC-1' },
        { id: 'm2', polizaId: 'pol-conc-r28', accountId: 'a2', accountCode: '201-01-001', accountName: 'Prov', referencia: 'F-1', concepto: 'Prov 1', cargo: 0, abono: 100, cfdiUuid: 'UUID-CANC-1' },
        { id: 'm3', polizaId: 'pol-conc-r28', accountId: 'a1', accountCode: '601-01-001', accountName: 'Gasto', referencia: 'F-2', concepto: 'Gasto 2', cargo: 200, abono: 0, cfdiUuid: 'UUID-VIG-2' },
        { id: 'm4', polizaId: 'pol-conc-r28', accountId: 'a2', accountCode: '201-01-001', accountName: 'Prov', referencia: 'F-2', concepto: 'Prov 2', cargo: 0, abono: 200, cfdiUuid: 'UUID-VIG-2' }
      ]
    };

    const createdDrafts: Array<Record<string, unknown>> = [];
    const unlinkedCalls: Array<{ companyId: string; cfdiIds: string[] }> = [];
    let summaryOut = { createdCount: -1, blockedConcentratedCount: -1, unlinkedCount: -1 };
    const createdPartial: Poliza = {
      ...polConcentrada,
      id: 'pol-rev-partial-1',
      folio: 16,
      totalCargos: 100,
      totalAbonos: 100,
      cfdiUuid: null,
      cfdiUuids: [],
      movements: []
    };

    const count = await reverseCancelledCfdiPolizas({
      companyId: 'comp-r28',
      currentYear: 2026,
      currentPeriod: 10,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [{ id: 'cfdi-canc-1', uuid: 'UUID-CANC-1', polizaId: 'pol-conc-r28' }],
      queryClient: new QueryClient(),
      getPolizasFn: async () => [polConcentrada],
      createPolizaFn: async (
        draft: Parameters<NonNullable<Parameters<typeof reverseCancelledCfdiPolizas>[0]['createPolizaFn']>>[0]
      ) => {
        createdDrafts.push(draft as unknown as Record<string, unknown>);
        return { ...createdPartial, concepto: draft.concepto };
      },
      unlinkCfdiPolizas: async (companyId, cfdiIds) => {
        unlinkedCalls.push({ companyId, cfdiIds });
      },
      onResult: (summary) => {
        summaryOut = summary;
      },
      toast: { success: () => undefined, info: () => undefined, warning: () => undefined, error: () => undefined }
    });

    expect(count).toBe(1);
    expect(summaryOut).toEqual({ createdCount: 1, blockedConcentratedCount: 0, unlinkedCount: 1 });
    expect(createdDrafts).toHaveLength(1);
    const movs = createdDrafts[0]!.movements as Array<{ cargo: number; abono: number }>;
    expect(movs).toHaveLength(2);
    expect(movs[0]).toMatchObject({ cargo: 0, abono: 100 });
    expect(movs[1]).toMatchObject({ cargo: 100, abono: 0 });
    expect(createdDrafts[0]!.totalCargos).toBe(100);
    expect(createdDrafts[0]!.totalAbonos).toBe(100);
    expect(createdDrafts[0]!.systemJobKey).toBe('REVERSE_PARTIAL:pol-conc-r28:UUID-CANC-1');
    expect(unlinkedCalls).toEqual([{ companyId: 'comp-r28', cfdiIds: ['cfdi-canc-1'] }]);

    // Subconjunto descuadrado sigue bloqueándose
    const polDescuadrada: Poliza = {
      ...polConcentrada,
      id: 'pol-conc-bad',
      movements: [polConcentrada.movements[0]!, polConcentrada.movements[2]!, polConcentrada.movements[3]!]
    };
    let badSummary = { createdCount: -1, blockedConcentratedCount: -1, unlinkedCount: -1 };
    const warnings: string[] = [];
    const badCount = await reverseCancelledCfdiPolizas({
      companyId: 'comp-r28',
      currentYear: 2026,
      currentPeriod: 10,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [{ id: 'cfdi-canc-1', uuid: 'UUID-CANC-1', polizaId: 'pol-conc-bad' }],
      queryClient: new QueryClient(),
      getPolizasFn: async () => [polDescuadrada],
      onResult: (s) => { badSummary = s; },
      toast: { success: () => undefined, info: () => undefined, warning: (t) => warnings.push(t), error: (t) => warnings.push(t) }
    });
    expect(badCount).toBe(0);
    expect(badSummary).toEqual({ createdCount: 0, blockedConcentratedCount: 1, unlinkedCount: 0 });
    expect(warnings.some((w) => w.includes('Reversión masiva bloqueada'))).toBe(true);

    // AddCfdiView solo descarta alerta si blockedConcentratedCount === 0 y hubo reversión/desvinculación
    const addCfdiSrc = readFileSync(resolve(process.cwd(), 'src/views/AddCfdiView.tsx'), 'utf8');
    expect(addCfdiSrc).toContain('reverseSummary.blockedConcentratedCount === 0');
    expect(addCfdiSrc).toContain('handleDismissCancelledAlert()');
  });
});
