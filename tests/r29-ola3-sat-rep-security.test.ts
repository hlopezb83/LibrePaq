import { afterEach, describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import * as fflate from 'fflate';
import { db } from '../src/server/connection';
import { createCompanyRecord } from '../src/server/repositories/companies.repo';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import { batchUploadCfdiXmlStrings } from '../src/server/repositories/cfdi-batch.repo';
import { unlinkReversedCancelledCfdisRepo } from '../src/server/repositories/cfdi-unlink.repo';
import { verifyCfdiStatusViaSatSoap } from '../src/server/repositories/sat-soap-download.service';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { extractCfdiTaxBreakdown } from '../src/shared/cfdi-xml-complements';
import { computeRepDocBreakdown } from '../src/shared/engine/auto-poliza-related';
import { reconcileSatMetadataWithVault, type SatMetadataRow } from '../src/shared/sat-metadata-parser';
import type { CfdiDocument, Poliza } from '../src/shared/types';
import { extractXmlStringsFromFiles } from '../src/views/cfdi/cfdiXmlUploadHelpers';
import { reverseCancelledCfdiPolizas } from '../src/lib/services/cfdi-reversal.service';
import { encryptPrivateKeyIfConfigured } from '../supabase/functions/sat-soap-sync/crypto-helpers';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';
import { handleVerificaDescarga } from '../supabase/functions/sat-soap-sync/handlers';
import type { SupabaseClient as EdgeSupabaseClient } from '../supabase/functions/sat-soap-sync/sat-client';
import { handleVerifyBatch } from '../supabase/functions/sat-status-verify/handlers';

const realFetch = globalThis.fetch;
const origFielKey = process.env.FIEL_ENCRYPTION_KEY;
const createdCompanyIds: string[] = [];
const createdEfosRfcs: string[] = [];

afterEach(() => {
  globalThis.fetch = realFetch;
  if (origFielKey === undefined) delete process.env.FIEL_ENCRYPTION_KEY;
  else process.env.FIEL_ENCRYPTION_KEY = origFielKey;

  while (createdCompanyIds.length > 0) {
    const cid = createdCompanyIds.pop()!;
    db.prepare('DELETE FROM poliza_cfdis WHERE company_id = ?').run(cid);
    db.prepare('DELETE FROM poliza_movements WHERE poliza_id IN (SELECT id FROM polizas WHERE company_id = ?)').run(cid);
    db.prepare('DELETE FROM polizas WHERE company_id = ?').run(cid);
    db.prepare('DELETE FROM cfdi_documents WHERE company_id = ?').run(cid);
    db.prepare('DELETE FROM period_locks WHERE company_id = ?').run(cid);
    db.prepare('DELETE FROM companies WHERE id = ?').run(cid);
  }
  while (createdEfosRfcs.length > 0) {
    const rfc = createdEfosRfcs.pop()!;
    db.prepare('DELETE FROM sat_efos_69b WHERE rfc = ?').run(rfc);
  }
});

describe('R29 Ola 3 — CR-03, AL-08, AL-09, AL-10, ME-01/02/03/05', () => {
  test('1. [CR-03] Cancela 2o CFDI de concentrado en periodo cerrado y emite alerta de cruce bancario', async () => {
    const comp = createCompanyRecord({
      name: 'CR03 Conc SA',
      rfc: 'CR3010101AAA',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 2
    });
    createdCompanyIds.push(comp.id);

    const origPolId = `pol_orig_${crypto.randomUUID().slice(0, 8)}`;
    const cfdi1Id = `cfdi_1_${crypto.randomUUID().slice(0, 8)}`;
    const cfdi2Id = `cfdi_2_${crypto.randomUUID().slice(0, 8)}`;
    const uuid1 = 'UUID-CONC-1111';
    const uuid2 = 'UUID-CONC-2222';
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid, origin, created_at)
       VALUES (?, ?, 'INGRESO', 10, '2026-01-15', 2026, 1, 'Cobro concentrado Ene', ?, 'ADD_AUTO', ?)`
    ).run(origPolId, comp.id, uuid1, nowIso);
    db.prepare(
      `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, poliza_id, xml_raw)
       VALUES (?, ?, ?, '2026-01-15', 'I', 'EMITIDO', 'A', '1', ?, 'CR03', 'CLI010101AA1', 'Cliente 1', 'Serv', '80101500', 'MXN', 1, 100, 0, 16, 0, 0, 116, 'PUE', '03', 'G03', 'CANCELADO', ?, '')`
    ).run(cfdi1Id, comp.id, uuid1, comp.rfc, origPolId);
    db.prepare(
      `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, poliza_id, xml_raw)
       VALUES (?, ?, ?, '2026-01-15', 'I', 'EMITIDO', 'A', '2', ?, 'CR03', 'CLI010101AA1', 'Cliente 2', 'Serv', '80101500', 'MXN', 1, 200, 0, 32, 0, 0, 232, 'PUE', '03', 'G03', 'CANCELADO', ?, '')`
    ).run(cfdi2Id, comp.id, uuid2, comp.rfc, origPolId);

    // Periodo 1 (Enero) bloqueado; Periodo 2 (Febrero) abierto
    setPeriodLock(comp.id, 2026, 1, true, 'Enero cerrado');

    const polConcentrada: Poliza = {
      id: origPolId,
      companyId: comp.id,
      tipo: 'INGRESO',
      folio: 10,
      fecha: '2026-01-15',
      ejercicio: 2026,
      periodo: 1,
      concepto: 'Cobro concentrado Ene',
      cfdiUuid: uuid1,
      cfdiUuids: [uuid1, uuid2],
      origin: 'ADD_AUTO',
      totalCargos: 348,
      totalAbonos: 348,
      isBalanced: true,
      createdAt: nowIso,
      movements: [
        { id: 'm1', polizaId: origPolId, accountId: 'a1', accountCode: '102-01-001', accountName: 'Bancos', referencia: 'F1', concepto: 'Cobro 1', cargo: 116, abono: 0, cfdiUuid: uuid1 },
        { id: 'm2', polizaId: origPolId, accountId: 'a2', accountCode: '401-01-001', accountName: 'Ingresos', referencia: 'F1', concepto: 'Ing 1', cargo: 0, abono: 116, cfdiUuid: uuid1 },
        { id: 'm3', polizaId: origPolId, accountId: 'a1', accountCode: '102-01-001', accountName: 'Bancos', referencia: 'F2', concepto: 'Cobro 2', cargo: 232, abono: 0, cfdiUuid: uuid2 },
        { id: 'm4', polizaId: origPolId, accountId: 'a2', accountCode: '401-01-001', accountName: 'Ingresos', referencia: 'F2', concepto: 'Ing 2', cargo: 0, abono: 232, cfdiUuid: uuid2 }
      ]
    };

    const storedPolizas: Array<Poliza & { reversedPolizaId?: string | null; systemJobKey?: string | null }> = [polConcentrada];
    const warnings: string[] = [];
    const makeToast = () => ({
      success: () => undefined,
      info: () => undefined,
      warning: (t: string, d?: string) => warnings.push(`${t} ${d ?? ''}`),
      error: () => undefined
    });

    const createPolizaStub = async (
      draft: Parameters<NonNullable<Parameters<typeof reverseCancelledCfdiPolizas>[0]['createPolizaFn']>>[0] & {
        reversedPolizaId?: string | null;
        systemJobKey?: string | null;
      }
    ): Promise<Poliza> => {
      const id = `pol_rev_${storedPolizas.length}`;
      db.prepare(
        `INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid, origin, reversed_poliza_id, system_job_key, created_at)
         VALUES (?, ?, ?, ?, ?, 2026, 2, ?, NULL, 'ADD_AUTO', ?, ?, ?)`
      ).run(id, comp.id, draft.tipo, storedPolizas.length + 10, draft.fecha, draft.concepto, draft.reversedPolizaId ?? null, draft.systemJobKey ?? null, nowIso);
      const totalCargos = Number(draft.movements.reduce((s, m) => s + m.cargo, 0).toFixed(2));
      const totalAbonos = Number(draft.movements.reduce((s, m) => s + m.abono, 0).toFixed(2));
      const created: Poliza & { reversedPolizaId?: string | null; systemJobKey?: string | null } = {
        ...polConcentrada,
        id,
        folio: storedPolizas.length + 10,
        fecha: draft.fecha,
        periodo: 2,
        concepto: draft.concepto,
        cfdiUuid: null,
        cfdiUuids: [],
        totalCargos,
        totalAbonos,
        reversedPolizaId: draft.reversedPolizaId ?? null,
        systemJobKey: draft.systemJobKey ?? null,
        movements: draft.movements.map((m, idx) => ({
          ...m,
          id: `${id}_m${idx}`,
          polizaId: id,
          referencia: m.referencia ?? '',
          concepto: m.concepto ?? draft.concepto,
          cfdiUuid: m.cfdiUuid ?? null,
          accountCode: 'accountCode' in m && typeof m.accountCode === 'string' ? m.accountCode : '102-01-001',
          accountName: 'accountName' in m && typeof m.accountName === 'string' ? m.accountName : 'Cuenta'
        }))
      };
      storedPolizas.push(created);
      return created;
    };

    // 1a) Reversión del 1er CFDI
    const count1 = await reverseCancelledCfdiPolizas({
      companyId: comp.id,
      currentYear: 2026,
      currentPeriod: 2,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [{ id: cfdi1Id, uuid: uuid1, polizaId: origPolId }],
      queryClient: new QueryClient(),
      getPolizasFn: async () => [...storedPolizas],
      createPolizaFn: createPolizaStub,
      unlinkCfdiPolizas: async (companyId, ids) => {
        const rev1 = storedPolizas.find((p) => p.systemJobKey === `REVERSE_PARTIAL:${origPolId}:${uuid1}`)!;
        unlinkReversedCancelledCfdisRepo(companyId, ids, rev1.id);
      },
      toast: makeToast()
    });
    expect(count1).toBe(1);
    expect(warnings.some((w) => w.toLowerCase().includes('conciliación bancaria'))).toBe(true);

    // 1b) Reversión del 2o CFDI del MISMO concentrado (sin duplicar UUID-1)
    let secondSummary = { createdCount: -1, blockedConcentratedCount: -1, unlinkedCount: -1 };
    const count2 = await reverseCancelledCfdiPolizas({
      companyId: comp.id,
      currentYear: 2026,
      currentPeriod: 2,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [{ id: cfdi2Id, uuid: uuid2, polizaId: origPolId }],
      queryClient: new QueryClient(),
      getPolizasFn: async () => [...storedPolizas],
      createPolizaFn: createPolizaStub,
      unlinkCfdiPolizas: async (companyId, ids) => {
        const rev2 = storedPolizas.find((p) => p.systemJobKey === `REVERSE_PARTIAL:${origPolId}:${uuid2}`)!;
        unlinkReversedCancelledCfdisRepo(companyId, ids, rev2.id);
      },
      onResult: (s) => { secondSummary = s; },
      toast: makeToast()
    });
    expect(count2).toBe(1);
    expect(secondSummary).toEqual({ createdCount: 1, blockedConcentratedCount: 0, unlinkedCount: 1 });
    const rev2Row = storedPolizas.find((p) => p.systemJobKey === `REVERSE_PARTIAL:${origPolId}:${uuid2}`);
    expect(rev2Row?.totalCargos).toBe(232);
    expect(rev2Row?.totalAbonos).toBe(232);

    const remainingLinked = db
      .query('SELECT count(*) as c FROM cfdi_documents WHERE company_id = ? AND poliza_id IS NOT NULL')
      .get(comp.id) as { c: number };
    expect(remainingLinked.c).toBe(0);
  });

  test('2. [AL-08 + ME-03] REP MonedaDR=MXN con MonedaP=USD y EquivalenciaDR ausente/1 usa factor 1 (sin 20x) y IEPS-only suma baseExento con hasRootExento', () => {
    const makeRepXml = (eqAttr: string) => `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-10T12:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="EMI010101AA1" Nombre="Emisor"/>
  <cfdi:Receptor Rfc="REC010101BB1" Nombre="Receptor" UsoCFDI="CP01"/>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Totales MontoTotalPagos="1000.00"/>
      <pago20:Pago FechaPago="2026-10-10T12:00:00" FormaDePagoP="03" MonedaP="USD" TipoCambioP="20.00" Monto="50.00">
        <pago20:DoctoRelacionado IdDocumento="DOC-MXN-1" MonedaDR="MXN" ${eqAttr} NumParcialidad="1" ImpSaldoAnt="1000.00" ImpPagado="1000.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02">
          <pago20:ImpuestosDR>
            <pago20:TrasladosDR>
              <pago20:TrasladoDR BaseDR="862.07" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="137.93"/>
            </pago20:TrasladosDR>
          </pago20:ImpuestosDR>
        </pago20:DoctoRelacionado>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital UUID="REP-AL08-1" FechaTimbrado="2026-10-10T12:01:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    for (const eqAttr of ['', 'EquivalenciaDR="1"', 'EquivalenciaDR="1.000000"']) {
      const xml = makeRepXml(eqAttr);
      const parsed = parseCfdiXmlString(xml);
      const full = parseCfdiFull(xml);
      expect(parsed.relatedDocs?.[0]?.equivalenciaDrInvalida).toBe(true);
      expect(full?.relatedDocs?.[0]?.equivalenciaDrInvalida).toBe(true);
      expect(parsed.taxBreakdown?.iva16).toBe(137.93);
      expect(full?.taxBreakdown?.iva16).toBe(137.93);
      expect(parsed.taxBreakdown?.base16).toBe(862.07);

      const cfdiDoc: CfdiDocument = {
        id: 'c-rep',
        companyId: 'cmp',
        uuid: 'REP-AL08-1',
        fecha: '2026-10-10',
        tipoComprobante: 'P',
        direction: 'RECIBIDO',
        serie: 'P',
        folio: '1',
        emisorRfc: 'EMI010101AA1',
        emisorNombre: 'Emisor',
        receptorRfc: 'REC010101BB1',
        receptorNombre: 'Receptor',
        conceptoPrincipal: 'Pago',
        claveProdServ: '84111506',
        moneda: parsed.moneda,
        tipoCambio: parsed.tipoCambio,
        subtotal: parsed.subtotal,
        descuento: 0,
        ivaTrasladado: parsed.ivaTrasladado,
        isrRetenido: 0,
        ivaRetenido: 0,
        total: parsed.total,
        metodoPago: 'PUE',
        formaPago: '03',
        usoCfdi: 'CP01',
        statusSat: 'VIGENTE',
        polizaId: null,
        polizaFolio: null,
        relatedDocs: parsed.relatedDocs,
        xmlRaw: xml
      };
      const repBreakdown = computeRepDocBreakdown(cfdiDoc, 100000, 13793);
      expect(repBreakdown.entries[0]?.payMxnCents).toBe(100000);
      expect(repBreakdown.entries[0]?.payIvaCents).toBe(13793);
    }

    // EquivalenciaDR válida (19.5) en impInHeaderCur cuando Totales no fija MontoTotalPagos
    const xmlValidMix = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-10T12:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="EMI010101AA1" Nombre="Emisor"/>
  <cfdi:Receptor Rfc="REC010101BB1" Nombre="Receptor" UsoCFDI="CP01"/>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Totales TotalTrasladosBaseIVAExento="0"/>
      <pago20:Pago FechaPago="2026-10-10T12:00:00" FormaDePagoP="03" MonedaP="USD" TipoCambioP="20.00" Monto="0">
        <pago20:DoctoRelacionado IdDocumento="DOC-VALID-EQ" MonedaDR="MXN" EquivalenciaDR="19.5" NumParcialidad="1" ImpSaldoAnt="1950.00" ImpPagado="1950.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="04"/>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital UUID="REP-AL08-VALID" FechaTimbrado="2026-10-10T12:01:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
    const validParsed = parseCfdiXmlString(xmlValidMix);
    const validFull = parseCfdiFull(xmlValidMix);
    expect(validParsed.relatedDocs?.[0]?.equivalenciaDrInvalida).toBeUndefined();
    expect(validParsed.total).toBe(2000);
    expect(validFull?.total).toBe(2000);

    // ME-03: Concepto 1 Exento (002) + Concepto 2 solo IEPS (003) -> baseExento suma ambos
    const xmlIepsMix = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-10T12:00:00" TipoDeComprobante="I" SubTotal="1500.00" Total="1540.00" Moneda="MXN" MetodoPago="PUE">
  <cfdi:Emisor Rfc="EMI010101AA1" Nombre="Emisor"/>
  <cfdi:Receptor Rfc="REC010101BB1" Nombre="Receptor" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="Exento IVA" ValorUnitario="1000" Importe="1000" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="1000" Impuesto="002" TipoFactor="Exento"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
    <cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="Solo IEPS" ValorUnitario="500" Importe="500" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="500" Impuesto="003" TipoFactor="Tasa" TasaOCuota="0.080000" Importe="40"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="40.00">
    <cfdi:Traslados>
      <cfdi:Traslado Base="1000.00" Impuesto="002" TipoFactor="Exento"/>
      <cfdi:Traslado Base="500.00" Impuesto="003" TipoFactor="Tasa" TasaOCuota="0.080000" Importe="40.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="ME03-IEPS-MIX" FechaTimbrado="2026-10-10T12:01:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;
    const parsedIeps = parseCfdiXmlString(xmlIepsMix);
    const fullIeps = parseCfdiFull(xmlIepsMix);
    const directBd = extractCfdiTaxBreakdown({ Comprobante: {} } as never, 0, 0);
    expect(directBd.base0).toBe(0);
    expect(parsedIeps.taxBreakdown?.baseExento).toBe(1500);
    expect(fullIeps?.taxBreakdown?.baseExento).toBe(1500);
  });

  test('3. [AL-09 ZIP-Bomb] extractXmlStringsFromFiles filtra no-XML, limita <= 2500 entradas y <= 50MB descomprimidos notificando truncamiento', async () => {
    const sampleXml = new TextEncoder().encode('<cfdi:Comprobante/>');

    // 3a) > 2500 XML entries + archivos no-XML
    const manyEntries: Record<string, Uint8Array> = { 'malware.exe': new Uint8Array([1, 2, 3]), 'readme.txt': new Uint8Array([4, 5]) };
    for (let i = 0; i < 2504; i++) {
      manyEntries[`doc_${i}.xml`] = sampleXml;
    }
    const zipMany = fflate.zipSync(manyEntries, { level: 0 });
    const fileMany = new File([zipMany], 'many.zip', { type: 'application/zip' });
    const warnMany: string[] = [];
    const outMany = await extractXmlStringsFromFiles([fileMany], {
      error: (m, d) => warnMany.push(`${m} ${d ?? ''}`.trim()),
      warning: (m, d) => warnMany.push(`${m} ${d ?? ''}`.trim())
    });
    expect(outMany).toHaveLength(2500);
    expect(warnMany.some((m) => m.includes('truncado'))).toBe(true);

    // 3b) ZIP bomb comprimido pequeño (<1MB) que excede 50MB descomprimidos
    const bigZeroPayload = new Uint8Array(4.5 * 1024 * 1024); // 4.5MB c/u, muy compresible
    bigZeroPayload.set(sampleXml, 0);
    const bombEntries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 12; i++) {
      bombEntries[`bomb_${i}.xml`] = bigZeroPayload; // 12 * 4.5MB = 54MB > 50MB
    }
    const zipBomb = fflate.zipSync(bombEntries, { level: 9 });
    expect(zipBomb.length).toBeLessThan(50 * 1024 * 1024);
    const fileBomb = new File([zipBomb], 'bomb.zip', { type: 'application/zip' });
    const warnBomb: string[] = [];
    const outBomb = await extractXmlStringsFromFiles([fileBomb], {
      error: (m, d) => warnBomb.push(`${m} ${d ?? ''}`.trim()),
      warning: (m, d) => warnBomb.push(`${m} ${d ?? ''}`.trim())
    });
    expect(outBomb).toHaveLength(11); // 11 * 4.5MB = 49.5MB <= 50MB; el 12o es truncado
    expect(warnBomb.some((m) => m.includes('truncado'))).toBe(true);
  }, 15_000); // El procesamiento de ambos archivos con cobertura compite con el build en CI.

  test('4. [AL-09 VERIFY_BATCH] omite SOAP en extranjeros y confirma la vigencia en periodo cerrado incluso sin cambios', async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response(
        '<s:Envelope><a:CodigoEstatus>S - OK</a:CodigoEstatus><a:Estado>Vigente</a:Estado><a:EstatusCancelacion>Ninguno</a:EstatusCancelacion><a:EsCancelable>Cancelable con aceptación</a:EsCancelable><a:ValidacionEFOS>200</a:ValidacionEFOS></s:Envelope>',
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const selectCols: string[] = [];
    const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
    const rowsData = [
      {
        id: 'cfdi-ext',
        company_id: 'cmp-v',
        uuid: 'EXT-20261010-1',
        status_sat: 'VIGENTE',
        poliza_id: null,
        emisor_rfc: 'XEXX010101000',
        receptor_rfc: 'EMP010101AA1',
        total: 100,
        xml_raw: '',
        tipo_comprobante: 'I',
        fecha: '2026-03-10',
        fecha_pago: null,
        is_foreign_no_cfdi: true,
        validacion_efos: null,
        es_cancelable: null,
        estatus_cancelacion: null
      },
      {
        id: 'cfdi-same',
        company_id: 'cmp-v',
        uuid: 'AAAAAAAA-0000-4000-8000-000000000011',
        status_sat: 'VIGENTE',
        poliza_id: null,
        emisor_rfc: 'EMI010101AA1',
        receptor_rfc: 'EMP010101AA1',
        total: 116,
        xml_raw: '<cfdi:Comprobante TipoDeComprobante="I" Total="116.00"/>',
        tipo_comprobante: 'I',
        fecha: '2026-03-10T12:00:00Z',
        fecha_pago: null,
        is_foreign_no_cfdi: false,
        validacion_efos: '200_LIMPIO',
        es_cancelable: 'Cancelable con aceptación',
        estatus_cancelacion: 'Ninguno'
      },
      {
        id: 'cfdi-efos-diff',
        company_id: 'cmp-v',
        uuid: 'AAAAAAAA-0000-4000-8000-000000000012',
        status_sat: 'VIGENTE',
        poliza_id: null,
        emisor_rfc: 'EMI010101AA1',
        receptor_rfc: 'EMP010101AA1',
        total: 116,
        xml_raw: '<cfdi:Comprobante TipoDeComprobante="I" Total="116.00"/>',
        tipo_comprobante: 'I',
        fecha: '2026-03-10T12:00:00Z',
        fecha_pago: null,
        is_foreign_no_cfdi: false,
        validacion_efos: null,
        es_cancelable: 'Cancelable con aceptación',
        estatus_cancelacion: 'Ninguno'
      }
    ];

    const client = {
      from(table: string) {
        const builder = {
          select(cols: string) {
            if (table === 'cfdi_documents') selectCols.push(cols);
            return builder;
          },
          eq() { return builder; },
          in() { return builder; },
          then(resolve: (res: { data: unknown[]; error: null }) => unknown) {
            if (table === 'cfdi_documents') return Promise.resolve({ data: rowsData, error: null }).then(resolve);
            if (table === 'period_locks') {
              return Promise.resolve({ data: [{ company_id: 'cmp-v', ejercicio: 2026, periodo: 3, is_locked: true }], error: null }).then(resolve);
            }
            return Promise.resolve({ data: [], error: null }).then(resolve);
          }
        };
        return builder;
      },
      async rpc(fn: string, params: Record<string, unknown>) {
        if (fn === 'sat_prepare_manual') return { data: 'manual', error: null };
        rpcCalls.push({ fn, params });
        return { data: true, error: null };
      }
    } as unknown as SupabaseClient;

    const res = await handleVerifyBatch(
      client,
      {
        companyId: 'cmp-v',
        items: [{ cfdiId: 'cfdi-ext' }, { cfdiId: 'cfdi-same' }, { cfdiId: 'cfdi-efos-diff' }]
      },
      {}
    );
    const body = (await res.json()) as { results: Array<Record<string, unknown>> };
    expect(selectCols[0]).toContain('is_foreign_no_cfdi');
    expect(selectCols[0]).toContain('validacion_efos');
    expect(selectCols[0]).toContain('es_cancelable');
    expect(selectCols[0]).toContain('estatus_cancelacion');
    expect(fetchCalls).toBe(2); // cfdi-ext omitido en SOAP
    expect(body.results[0]?.ok).toBe(false);
    expect(body.results[1]?.evidenceSaved).toBe(true);
    expect(body.results[2]?.evidenceSaved).toBe(true);
    expect(rpcCalls.map(r=>r.params.p_doc)).toEqual(['cfdi-same','cfdi-efos-diff']);
    for (const call of rpcCalls) {
      expect(call.fn).toBe('sat_confirm_manual');
      expect(call.params.p_result).toMatchObject({status:'VIGENTE',efos:'200_LIMPIO',
        cancellation:'Ninguno',cancelable:'Cancelable con aceptación'});
    }
  });

  test('5. [AL-10] sat-soap-sync baja p_limit=10, valida rfcMismatch (400 sin llamar SAT) y marca ERROR si numCfdis>0 y parsedList=0', async () => {
    process.env.FIEL_ENCRYPTION_KEY = 'r29-cron-key';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const encPem = await encryptPrivateKeyIfConfigured(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());

    const rpcLimits: number[] = [];
    const reqUpdates: Array<Record<string, unknown>> = [];

    const makeWorkerClient = (opts: { fielRfc: string; compRfc: string }) => ({
      from(table: string) {
        const filters: Array<[string, unknown]> = [];
        let mode: 'select' | 'update' = 'select';
        let updateVals: Record<string, unknown> = {};
        const builder = {
          select() { return builder; },
          update(v: Record<string, unknown>) { mode = 'update'; updateVals = v; return builder; },
          eq(k: string, v: unknown) { filters.push([k, v]); return builder; },
          in(k: string, v: unknown[]) { filters.push([k, v]); return builder; },
          or(k: string) { filters.push(['or', k]); return builder; },
          gte() { return builder; },
          lte() { return builder; },
          gt() { return builder; },
          order() { return builder; },
          limit() { return builder; },
          maybeSingle() {
            if (table === 'fiel_credentials') {
              return Promise.resolve({
                data: { cer_base64: Buffer.from('C').toString('base64'), private_key_pem: encPem, rfc_titular: opts.fielRfc },
                error: null
              });
            }
            if (table === 'companies') {
              return Promise.resolve({ data: { rfc: opts.compRfc, name: 'Emp' }, error: null });
            }
            return Promise.resolve({ data: null, error: null });
          },
          then(resolve: (v: { data: unknown; count?: number; error: null }) => unknown) {
            if (mode === 'update') {
              if (table === 'sat_download_requests') reqUpdates.push(updateVals);
              return Promise.resolve({ data: [], error: null }).then(resolve);
            }
            if (table === 'cfdi_documents') {
              return Promise.resolve({ data: [], count: 0, error: null }).then(resolve);
            }
            return Promise.resolve({ data: [], error: null }).then(resolve);
          }
        };
        return builder;
      },
      async rpc(fn: string, params: Record<string, unknown>) {
        if (fn === 'claim_sat_download_requests_atomic') {
          rpcLimits.push(Number(params.p_limit));
          return { data: [{ id: 'req-1', id_solicitud_sat: 'SOL-1', cfdis_descargados: 0 }], error: null };
        }
        return { data: null, error: null };
      }
    }) as unknown as EdgeSupabaseClient;

    // 5a) rfcMismatch omite llamadas SAT y devuelve HTTP 400
    let satCalled = 0;
    globalThis.fetch = (async () => { satCalled++; return new Response('', { status: 500 }); }) as unknown as typeof fetch;
    const mismatchRes = await handleVerificaDescarga(
      makeWorkerClient({ fielRfc: 'OTRO010101AA1', compRfc: 'EMP010101BB1' }),
      { action: 'verifica-descarga', companyId: 'cmp-cron' },
      {}
    );
    expect(mismatchRes.status).toBe(400);
    expect(satCalled).toBe(0);
    expect(reqUpdates[0]).toMatchObject({
      estado_solicitud: 'ERROR', last_error: expect.stringContaining('e.firma'),
      next_retry_at: null, last_attempt_at: expect.any(String)
    });

    // 5b) ZIP descargado con numCfdis=3 pero parsedList.length=0 marca ERROR y usa p_limit=10
    reqUpdates.length = 0;
    const emptyZipB64 = Buffer.from(fflate.zipSync({ 'readme.txt': new TextEncoder().encode('sin xml') })).toString('base64');
    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes('Autenticacion.svc')) return new Response('<s:Envelope><AutenticaResult>T</AutenticaResult></s:Envelope>', { status: 200 });
      if (u.includes('VerificaSolicitudDescargaService.svc')) {
        return new Response('<s:Envelope><VerificaSolicitudDescargaResult EstadoSolicitud="3" CodEstatus="5000" NumeroCFDIs="3"><IdsPaquetes>PAQ-EMPTY</IdsPaquetes></VerificaSolicitudDescargaResult></s:Envelope>', { status: 200 });
      }
      if (u.includes('DescargaMasivaService.svc')) {
        return new Response(`<s:Envelope><Paquete>${emptyZipB64}</Paquete></s:Envelope>`, { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    await handleVerificaDescarga(
      makeWorkerClient({ fielRfc: 'EMP010101BB1', compRfc: 'EMP010101BB1' }),
      { action: 'verifica-descarga', companyId: 'cmp-cron' },
      {}
    );
    expect(rpcLimits[0]).toBe(10);
    const finalReqUpd = reqUpdates.find((u) => u.estado_solicitud === 'ERROR');
    expect(finalReqUpd).toBeDefined();
  });

  test('6. [ME-01 + ME-02 + ME-05] Metadata REP amountDiff=0 y CANCELLED_ABSENT_IN_VAULT; batchUpload PERIOD_LOCKED->skippedLocked; SOAP cruza 69-B y preserva validacion_efos en No Encontrado', async () => {
    // ME-01: Metadata
    const metaRows: SatMetadataRow[] = [
      {
        uuid: 'REP-MATCH-1', rfcEmisor: 'PROV010101AA1', nombreEmisor: 'Prov', rfcReceptor: 'EMP010101AA1', nombreReceptor: 'Emp',
        rfcPac: 'PAC', fechaEmision: '2026-10-10', fechaCertificacionSat: '2026-10-10', monto: 0, efectoComprobante: 'P',
        estatusSat: 'VIGENTE', fechaCancelacion: null, lineNumber: 1
      },
      {
        uuid: 'CANC-ABSENT-1', rfcEmisor: 'PROV010101AA1', nombreEmisor: 'Prov', rfcReceptor: 'EMP010101AA1', nombreReceptor: 'Emp',
        rfcPac: 'PAC', fechaEmision: '2026-10-10', fechaCertificacionSat: '2026-10-10', monto: 500, efectoComprobante: 'I',
        estatusSat: 'CANCELADO', fechaCancelacion: '2026-10-12', lineNumber: 2
      }
    ];
    const vaultRep: CfdiDocument = {
      id: 'v-rep', companyId: 'c1', uuid: 'REP-MATCH-1', fecha: '2026-10-10', tipoComprobante: 'P', direction: 'RECIBIDO',
      serie: 'P', folio: '1', emisorRfc: 'PROV010101AA1', emisorNombre: 'Prov', receptorRfc: 'EMP010101AA1', receptorNombre: 'Emp',
      conceptoPrincipal: 'Pago', claveProdServ: '84111506', moneda: 'MXN', tipoCambio: 1, subtotal: 1000, descuento: 0,
      ivaTrasladado: 0, isrRetenido: 0, ivaRetenido: 0, total: 1000, metodoPago: 'PUE', formaPago: '03', usoCfdi: 'CP01',
      statusSat: 'VIGENTE', polizaId: null, polizaFolio: null, xmlRaw: ''
    };
    const recon = reconcileSatMetadataWithVault(metaRows, [vaultRep], 'EMP010101AA1');
    const byUuid = new Map(recon.findings.map((f) => [f.uuid, f]));
    expect(byUuid.get('REP-MATCH-1')).toMatchObject({ status: 'MATCHED', amountDiff: 0 });
    expect(byUuid.get('CANC-ABSENT-1')?.status).toBe('CANCELLED_ABSENT_IN_VAULT');

    // ME-02: batchUploadCfdiXmlStrings PERIOD_LOCKED -> skippedLocked
    const comp = createCompanyRecord({
      name: 'ME02 Batch SA',
      rfc: 'ME2010101AA1',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 4
    });
    createdCompanyIds.push(comp.id);
    setPeriodLock(comp.id, 2026, 3, true, 'Marzo cerrado');
    const lockedXml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-03-10T12:00:00" TipoDeComprobante="I" SubTotal="100" Total="116" Moneda="MXN" MetodoPago="PUE">
  <cfdi:Emisor Rfc="PRO010101AA1" Nombre="Prov"/><cfdi:Receptor Rfc="${comp.rfc}" Nombre="Emp" UsoCFDI="G03"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="S" ValorUnitario="100" Importe="100"/></cfdi:Conceptos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="UUID-LOCKED-ME02" FechaTimbrado="2026-03-10T12:01:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;
    const batchOut = batchUploadCfdiXmlStrings(comp, [lockedXml]);
    expect(batchOut.skippedLocked).toBe(1);
    expect(batchOut.rejectedErrors).toHaveLength(0);

    // ME-05: verifyCfdiStatusViaSatSoap cruza sat_efos_69b y no sobrescribe validacion_efos en No Encontrado
    const cleanCfdiId = `cfdi_nf_${crypto.randomUUID().slice(0, 8)}`;
    const efosRfc = 'EFOS290101AA1';
    createdEfosRfcs.push(efosRfc);
    const efosCfdiId = `cfdi_efos_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, validacion_efos, xml_raw)
       VALUES (?, ?, 'UUID-NF-29', '2026-04-10', 'I', 'RECIBIDO', 'A', '1', 'LIM290101AA1', 'Limpio', ?, 'Emp', 'S', '80101500', 'MXN', 1, 100, 0, 16, 0, 0, 116, 'PUE', '03', 'G03', 'VIGENTE', '200_LIMPIO', '<cfdi:Comprobante TipoDeComprobante="I" Total="116.00"/>')`
    ).run(cleanCfdiId, comp.id, comp.rfc);
    db.prepare(
      `INSERT INTO sat_efos_69b (rfc, nombre, situacion, fecha_publicacion, updated_at) VALUES (?, 'EFOS SA', 'DEFINITIVO', '2026-01-01', ?)`
    ).run(efosRfc, new Date().toISOString());
    db.prepare(
      `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, xml_raw)
       VALUES (?, ?, 'UUID-EFOS-29', '2026-04-10', 'I', 'RECIBIDO', 'A', '2', ?, 'Efos', ?, 'Emp', 'S', '80101500', 'MXN', 1, 100, 0, 16, 0, 0, 116, 'PUE', '03', 'G03', 'VIGENTE', '<cfdi:Comprobante TipoDeComprobante="I" Total="116.00"/>')`
    ).run(efosCfdiId, comp.id, efosRfc, comp.rfc);

    globalThis.fetch = (async () =>
      new Response(
        '<s:Envelope><a:CodigoEstatus>N - 602</a:CodigoEstatus><a:Estado>No Encontrado</a:Estado></s:Envelope>',
        { status: 200 }
      )) as unknown as typeof fetch;

    const nfRes = await verifyCfdiStatusViaSatSoap(cleanCfdiId);
    expect(nfRes.validacionEfos).toBe('200_LIMPIO');
    const nfRow = db.query('SELECT validacion_efos FROM cfdi_documents WHERE id = ?').get(cleanCfdiId) as { validacion_efos: string };
    expect(nfRow.validacion_efos).toBe('200_LIMPIO');

    const efosRes = await verifyCfdiStatusViaSatSoap(efosCfdiId);
    expect(efosRes.validacionEfos).toBe('100_PRESUNTO_O_DEFINITIVO_69B');
    const efosRow = db.query('SELECT validacion_efos FROM cfdi_documents WHERE id = ?').get(efosCfdiId) as { validacion_efos: string };
    expect(efosRow.validacion_efos).toBe('100_PRESUNTO_O_DEFINITIVO_69B');
  });

  test('7. Invariantes de código: archivos src/ propios <= 350 líneas y 0 ": any" en UI', () => {
    const ownedSrcFiles = [
      'src/server/repositories/cfdi-unlink.repo.ts',
      'src/lib/services/cfdi-reversal.service.ts',
      'src/shared/cfdi-xml.ts',
      'supabase/functions/_shared/cfdi-parser.ts',
      'supabase/functions/_shared/cfdi-relaciones.ts',
      'supabase/functions/_shared/cfdi-pago20.ts',
      'supabase/functions/_shared/cfdi-pago-impuestos.ts',
      'supabase/functions/_shared/cfdi-pago-documentos.ts',
      'supabase/functions/_shared/cfdi-impuestos.ts',
      'src/shared/cfdi-xml-complements.ts',
      'src/shared/engine/auto-poliza-related.ts',
      'src/views/cfdi/cfdiXmlUploadHelpers.ts',
      'src/shared/sat-metadata-parser.ts',
      'src/server/repositories/cfdi-batch.repo.ts',
      'src/server/repositories/sat-soap-download.service.ts'
    ];
    for (const rel of ownedSrcFiles) {
      const content = readFileSync(resolve(process.cwd(), rel), 'utf8');
      const lines = content.split('\n').length;
      expect(lines).toBeLessThanOrEqual(350);
      if (rel.startsWith('src/views/')) {
        expect(content).not.toMatch(/:\s*any\b/);
        expect(content).not.toMatch(/\bas\s+any\b/);
      }
    }
  });
});
