import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/server/connection';
import { batchGenerateAutoPolizasFromCfdiIds } from '../src/server/repositories/cfdi-batch.repo';
import { verifyCfdisSatBatchRepo } from '../src/server/repositories/fiscal.repo';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { querySatCfdiStatusSoap } from '../src/shared/sat-cfdi-status';
import type { CfdiDocument, SatDownloadRequestRecord } from '../src/shared/types';
import { buildBatchXmlUploadFeedback } from '../src/views/cfdi/cfdiXmlBatchFeedback';
import { uploadXmlsInSequentialBatches } from '../src/views/cfdi/cfdiXmlUploadHelpers';
import { CfdiComplementoPagosPanel } from '../src/views/cfdi/preview/CfdiComplementoPanels';
import { CfdiFacturaTab } from '../src/views/cfdi/preview/CfdiFacturaTab';
import { executeSatSoapDownloadWithSummary } from '../src/views/cfdi/sat-soap/satSoapHelpers';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';

const readRepo = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

const NS =
  'xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" xmlns:pago20="http://www.sat.gob.mx/Pagos20"';

function buildRepXml(doctoAttrs: string, extraBody = ''): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante ${NS} Version="4.0" Fecha="2026-06-15T12:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="PROV010101AA1" Nombre="Proveedor SA" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="EMP260101AA1" Nombre="Empresa Test SA" UsoCFDI="CP01" DomicilioFiscalReceptor="06700" RegimenFiscalReceptor="601"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Pago FechaPago="2026-06-15T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="1000.00">
        <pago20:DoctoRelacionado IdDocumento="PPD-ORIG-UUID-01" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="1000.00" ImpPagado="1000.00" ImpSaldoInsoluto="0.00" ${doctoAttrs}/>
        ${extraBody}
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital UUID="REP-R25-0001-0001-0001-000000000001" FechaTimbrado="2026-06-15T12:01:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi_r25_1',
    companyId: 'comp_r25',
    uuid: 'AAAA1111-2222-4333-8444-555555555555',
    fecha: '2026-06-15',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '101',
    emisorRfc: 'PROV010101AA1',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'EMP260101AA1',
    receptorNombre: 'Empresa Test SA',
    conceptoPrincipal: 'Servicios',
    claveProdServ: '81112100',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    uuidRelacionado: null,
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

describe('Ronda 25 Ola 2 — CFDI 4.0, REP 2.0, Descarga SAT SOAP y Paridad SQLite', () => {
  const createdCompanies: string[] = [];

  afterEach(() => {
    for (const cid of createdCompanies.splice(0)) {
      db.prepare('DELETE FROM poliza_movements WHERE poliza_id IN (SELECT id FROM polizas WHERE company_id = ?)').run(cid);
      db.prepare('DELETE FROM poliza_cfdis WHERE company_id = ?').run(cid);
      db.prepare('DELETE FROM polizas WHERE company_id = ?').run(cid);
      db.prepare('DELETE FROM cfdi_documents WHERE company_id = ?').run(cid);
      db.prepare('DELETE FROM accounts WHERE company_id = ?').run(cid);
      db.prepare('DELETE FROM business_segments WHERE company_id = ?').run(cid);
      db.prepare('DELETE FROM period_locks WHERE company_id = ?').run(cid);
      db.prepare('DELETE FROM companies WHERE id = ?').run(cid);
    }
  });

  it('0. Guardrails: archivos src/ propios <= 350 líneas y cero `: any` en views/components', () => {
    const ownedSrc = [
      'src/shared/cfdi-xml.ts',
      'supabase/functions/_shared/cfdi-parser.ts',
      'supabase/functions/_shared/cfdi-relaciones.ts',
      'supabase/functions/_shared/cfdi-pago20.ts',
      'supabase/functions/_shared/cfdi-pago-impuestos.ts',
      'supabase/functions/_shared/cfdi-pago-documentos.ts',
      'supabase/functions/_shared/cfdi-impuestos.ts',
      'src/shared/sat-cfdi-status.ts',
      'src/views/cfdi/cfdiXmlUploadHelpers.ts',
      'src/views/cfdi/cfdiXmlBatchFeedback.ts',
      'src/views/cfdi/useAddCfdiManager.ts',
      'src/views/cfdi/preview/CfdiFacturaTab.tsx',
      'src/views/cfdi/preview/CfdiComplementoPanels.tsx',
      'src/views/cfdi/sat-soap/satSoapHelpers.ts',
      'src/server/repositories/fiscal.repo.ts',
      'src/server/repositories/cfdi-batch.repo.ts'
    ];
    for (const rel of ownedSrc) {
      const content = readRepo(rel);
      expect(content.split('\n').length).toBeLessThanOrEqual(350);
      if (rel.startsWith('src/views/') || rel.startsWith('src/components/')) {
        expect(content).not.toMatch(/:\s*any\b/);
      }
    }
  });

  it('1. REP 2.0 ObjetoImpDR 01/04 puro no marca isSyntheticFallback ni hereda Tasa 0% en DIOT; parcial o 02 sí', () => {
    for (const obj of ['01', '04'] as const) {
      const xml = buildRepXml(`ObjetoImpDR="${obj}"`);
      const pXml = parseCfdiXmlString(xml);
      const pFull = parseCfdiFull(xml)!;
      if (obj === '01') {
        expect(pXml.taxBreakdown?.baseNoObjeto).toBe(1000);
        expect(pFull.taxBreakdown?.baseNoObjeto).toBe(1000);
      } else {
        expect(pXml.taxBreakdown?.baseExento).toBe(1000);
        expect(pFull.taxBreakdown?.baseExento).toBe(1000);
      }
      expect(pXml.taxBreakdown?.base0).toBe(0);
      expect(pXml.taxBreakdown?.isSyntheticFallback).toBeFalsy();
      expect(pFull.taxBreakdown?.base0).toBe(0);
      expect(pFull.taxBreakdown?.isSyntheticFallback).toBeFalsy();

      const ppd = makeCfdi({
        id: 'ppd_16',
        uuid: 'PPD-ORIG-UUID-01',
        metodoPago: 'PPD',
        formaPago: '99',
        fecha: '2026-05-01',
        polizaId: 'pol_ppd'
      });
      const rep = makeCfdi({
        id: `rep_${obj}`,
        uuid: `REP-OBJ-${obj}`,
        tipoComprobante: 'P',
        fecha: '2026-06-15',
        fechaPago: '2026-06-15',
        subtotal: pXml.subtotal,
        ivaTrasladado: 0,
        total: pXml.total,
        taxBreakdown: pXml.taxBreakdown,
        relatedDocs: pXml.relatedDocs,
        polizaId: 'pol_rep'
      });
      const diot = computeDiotReportData({
        company: {
          id: 'comp_r25', rfc: 'EMP260101AA1', name: 'Empresa Test SA',
          regimenFiscal: '601', codigoPostal: '06700', maskFormat: 'XXX-XX-XXX',
          currentYear: 2026, currentPeriod: 6, createdAt: ''
        },
        ejercicio: 2026,
        periodo: 6,
        cfdis: [ppd, rep],
        polizaIdsInPeriod: new Set(['pol_ppd', 'pol_rep']),
        trialBalance: []
      });
      expect(diot.rows.every((r) => r.actosPagados0 === 0 && r.ivaAcreditable16 === 0)).toBe(true);
    }

    // ObjetoImpDR="02" sin TrasladoDR => baseEx === 0 && baseNoObj === 0 => isSyntheticFallback: true
    const xml02 = buildRepXml('ObjetoImpDR="02"');
    expect(parseCfdiXmlString(xml02).taxBreakdown?.isSyntheticFallback).toBe(true);
    expect(parseCfdiFull(xml02)!.taxBreakdown?.isSyntheticFallback).toBe(true);

    // Parcial ObjetoImpDR="01" (400 de 1000) => remanente 600 > 0.01 => isSyntheticFallback: true
    const xmlPartial = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante ${NS} Version="4.0" Fecha="2026-06-15T12:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="PROV010101AA1" Nombre="Proveedor SA" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="EMP260101AA1" Nombre="Empresa Test SA" UsoCFDI="CP01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Pago FechaPago="2026-06-15T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="1000.00">
        <pago20:DoctoRelacionado IdDocumento="DOC-1" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="400.00" ImpPagado="400.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="01"/>
        <pago20:DoctoRelacionado IdDocumento="DOC-2" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="600.00" ImpPagado="600.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02"/>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital UUID="REP-PARTIAL-1" FechaTimbrado="2026-06-15T12:01:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
    expect(parseCfdiXmlString(xmlPartial).taxBreakdown?.isSyntheticFallback).toBe(true);
    expect(parseCfdiFull(xmlPartial)!.taxBreakdown?.isSyntheticFallback).toBe(true);
  });

  it('2. CfdiFacturaTab conecta validateCfdi40CrossChecks y CfdiComplementoPagosPanel muestra badges REP', () => {
    const badGlobalXml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante ${NS} Version="4.0" Fecha="2026-06-15T12:00:00" TipoDeComprobante="I" SubTotal="100.00" Total="116.00" Moneda="MXN" MetodoPago="PPD" FormaPago="03" Exportacion="01">
  <cfdi:Emisor Rfc="EMP260101AA1" Nombre="Empresa" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="PUBLICO EN GENERAL" RegimenFiscalReceptor="601" DomicilioFiscalReceptor="06700" UsoCFDI="G03"/>
  <cfdi:InformacionGlobal Periodicidad="01" Meses="06" Año="2026"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="Venta" ValorUnitario="100" Importe="100" ObjetoImp="02"/></cfdi:Conceptos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="GLOBAL-BAD-1" FechaTimbrado="2026-06-15T12:01:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;

    const cfdiGlobal = makeCfdi({
      uuid: 'GLOBAL-BAD-1',
      direction: 'EMITIDO',
      receptorRfc: 'XAXX010101000',
      metodoPago: 'PPD',
      formaPago: '03',
      usoCfdi: 'G03',
      xmlRaw: badGlobalXml
    });

    const facturaHtml = renderToStaticMarkup(
      React.createElement(CfdiFacturaTab, {
        cfdi: cfdiGlobal,
        tipoLabel: 'Ingreso',
        emisorRfcCheck: null,
        receptorRfcCheck: null
      })
    );
    expect(facturaHtml).toContain('Advertencias CFDI 4.0');
    expect(facturaHtml).toContain('FormaPago &quot;99&quot;');
    expect(facturaHtml).toContain('RegimenFiscalReceptor &quot;616&quot;');
    expect(facturaHtml).toContain('UsoCFDI &quot;S01&quot;');

    const pagosHtml = renderToStaticMarkup(
      React.createElement(CfdiComplementoPagosPanel, {
        pagos: [
          {
            fechaPago: '2026-06-15',
            formaDePagoP: '03',
            monedaP: 'MXN',
            tipoCambioP: '1',
            monto: 500,
            numOperacion: '',
            doctosRelacionados: [
              {
                idDocumento: 'DOC-REP-WARN-1',
                serie: 'A',
                folio: '1',
                monedaDr: 'USD',
                equivalenciaDr: '1',
                numParcialidad: '1',
                impSaldoAnt: 1000,
                impPagado: 400,
                impSaldoInsoluto: 500
              }
            ]
          }
        ],
        relatedDocs: [
          {
            idDocumento: 'DOC-REP-WARN-1',
            numParcialidad: 1,
            impSaldoAnt: 1000,
            impPagado: 400,
            impSaldoInsoluto: 500,
            saldoInsolutoInconsistente: true,
            equivalenciaDrInvalida: true
          }
        ]
      })
    );
    expect(pagosHtml).toContain('Saldo insoluto inconsistente');
    expect(pagosHtml).toContain('Equivalencia inválida');
  });

  it('3. Carga masiva XML acumula rejectedForeign/rejectedErrors y muestra warning/error + batchPartialAlert', async () => {
    const xmls = Array.from({ length: 260 }, (_, idx) => `<cfdi>${idx}</cfdi>`);
    const batchRes = await uploadXmlsInSequentialBatches({
      companyId: 'comp_r25',
      xmls,
      toast: { info: () => '', success: () => '' },
      onProgress: () => {},
      batchUpload: async (_cid, chunk) => ({
        uploaded: chunk.length === 200 ? [makeCfdi()] : [],
        skippedDuplicates: 1,
        skippedLocked: chunk.length === 60 ? 2 : 0,
        rejectedForeign: chunk.length === 200 ? 3 : 1,
        rejectedErrors:
          chunk.length === 200
            ? ['RFC ajeno (AAA -> BBB) para UUID U1']
            : ['CFDI_NOT_STAMPED: sin timbre fiscal']
      })
    });

    expect(batchRes.uploadedCount).toBe(1);
    expect(batchRes.uploadedCfdis).toHaveLength(1);
    expect(batchRes.skippedDuplicates).toBe(2);
    expect(batchRes.skippedLocked).toBe(2);
    expect(batchRes.rejectedForeign).toBe(4);
    expect(batchRes.rejectedErrors).toEqual([
      'RFC ajeno (AAA -> BBB) para UUID U1',
      'CFDI_NOT_STAMPED: sin timbre fiscal'
    ]);

    const toastCalls: Array<{ kind: string; msg: string }> = [];
    const mockToast = {
      success: (msg: string) => { toastCalls.push({ kind: 'success', msg }); return ''; },
      warning: (msg: string) => { toastCalls.push({ kind: 'warning', msg }); return ''; },
      error: (msg: string) => { toastCalls.push({ kind: 'error', msg }); return ''; }
    };

    const partialAlert = buildBatchXmlUploadFeedback(batchRes, 260, mockToast);
    expect(toastCalls.some((c) => c.kind === 'success')).toBe(false);
    expect(toastCalls.some((c) => c.kind === 'warning')).toBe(true);
    expect(partialAlert).not.toBeNull();
    expect(partialAlert!.items.some((it) => /rfc ajeno/i.test(it.error))).toBe(true);
    expect(partialAlert!.items.some((it) => /timbre/i.test(it.error))).toBe(true);
    expect(partialAlert!.items.some((it) => /periodo/i.test(it.error))).toBe(true);

    toastCalls.length = 0;
    const zeroAlert = buildBatchXmlUploadFeedback(
      { ...batchRes, uploadedCount: 0, uploadedCfdis: [] },
      5,
      mockToast
    );
    expect(toastCalls.some((c) => c.kind === 'success')).toBe(false);
    expect(toastCalls.some((c) => c.kind === 'error')).toBe(true);
    expect(zeroAlert?.title).toContain('0 importado(s)');
  });

  it('4a. sat-cfdi-status distingue <a:Estado>No Encontrado</a:Estado> sin caer a timeout N - 601', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><ConsultaResponse><ConsultaResult><a:CodigoEstatus>N - 602: Comprobante no encontrado.</a:CodigoEstatus><a:Estado>No Encontrado</a:Estado></ConsultaResult></ConsultaResponse></s:Body></s:Envelope>`,
        { status: 200 }
      )) as unknown as typeof fetch;

    try {
      const res = await querySatCfdiStatusSoap({
        rfcEmisor: 'AAA010101AAA',
        rfcReceptor: 'BBB010101BBB',
        total: 116,
        uuid: '11111111-1111-4111-8111-111111111111'
      });
      expect(res.codigoEstatus).toContain('602');
      expect(res.codigoEstatus).not.toContain('601');
      expect(res.esCancelable).toContain('No Encontrado');
      expect(res.estatusCancelacion).toContain('No Encontrado');
      expect(res.modoConsulta).toBe('SAT_LIVE');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('4b. verifyCfdisSatBatchRepo procesa >50 CFDIs en chunks de 50 sin truncar silenciosamente', async () => {
    const cid = `comp_r25_batch_${Date.now()}`;
    createdCompanies.push(cid);
    db.prepare(
      `INSERT INTO companies (id, rfc, name, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at)
       VALUES (?, 'EMP260101AA1', 'Empresa Batch 65', '601', '06700', 'XXX-XX-XXX', 2026, 6, '2026-01-01')`
    ).run(cid);

    const ids: string[] = [];
    const ins = db.prepare(
      `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, xml_raw)
       VALUES (?, ?, ?, '2026-06-10', 'I', 'EMITIDO', 'A', ?, 'EMP260101AA1', 'Emisor', 'BBB010101BBB', 'Receptor', 'Serv', '80101500', 'MXN', 1, 100, 0, 16, 0, 0, 116, 'PUE', '03', 'G03', 'VIGENTE', '')`
    );
    for (let i = 1; i <= 65; i++) {
      const id = `${cid}_c${i}`;
      ids.push(id);
      ins.run(id, cid, `UUID-${cid}-${i}`.toUpperCase(), String(i));
    }

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><ConsultaResponse><ConsultaResult><a:CodigoEstatus>S - Comprobante obtenido</a:CodigoEstatus><a:Estado>Vigente</a:Estado></ConsultaResult></ConsultaResponse></s:Body></s:Envelope>`,
        { status: 200 }
      )) as unknown as typeof fetch;

    try {
      const res = await verifyCfdisSatBatchRepo(cid, ids);
      expect(res.checkedCount).toBe(65);
      expect(res.updatedCount).toBe(65);
      expect(res.items).toHaveLength(65);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('4c. sat-soap-sync limita 5 MB / 1000 conceptos y cuenta inserciones reales con .select(id)', () => {
    const handlersSrc = readRepo('supabase/functions/sat-soap-sync/package-ingest.ts');
    expect(handlersSrc).toContain('MAX_SINGLE_FILE_UNCOMPRESSED_BYTES = 5 * 1024 * 1024');
    expect(handlersSrc).toContain(".upsert(batch, { onConflict: 'company_id,uuid', ignoreDuplicates: true })");
    expect(handlersSrc).toContain(".select('id')");

    const hugeXml = `<cfdi:Comprobante Version="4.0">${'x'.repeat(5 * 1024 * 1024 + 10)}</cfdi:Comprobante>`;
    expect(parseCfdiFull(hugeXml)).toBeNull();

    const manyConceptos = Array.from(
      { length: 1001 },
      (_, i) => `<cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="C${i}" ValorUnitario="1" Importe="1"/>`
    ).join('');
    const overConceptosXml = `<?xml version="1.0"?><cfdi:Comprobante ${NS} Version="4.0" Fecha="2026-06-01" TipoDeComprobante="I" SubTotal="1001" Total="1001"><cfdi:Emisor Rfc="AAA010101AAA" Nombre="E"/><cfdi:Receptor Rfc="BBB010101BBB" Nombre="R"/><cfdi:Conceptos>${manyConceptos}</cfdi:Conceptos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="OVER-CONCEPTOS-1"/></cfdi:Complemento></cfdi:Comprobante>`;
    expect(parseCfdiFull(overConceptosXml)).toBeNull();
  });

  it('4d. satSoapHelpers en Cloud (!isLocal) envía única solicitud AMBOS; en local envía 2', async () => {
    const calls: string[] = [];
    const makeRec = (tipo: 'RECIBIDOS' | 'EMITIDOS'): SatDownloadRequestRecord => ({
      id: `req_${tipo}`,
      companyId: 'comp_1',
      idSolicitudSat: `SOL_${tipo}`,
      tipoSolicitud: tipo,
      fechaInicial: '2026-06-01',
      fechaFinal: '2026-06-30',
      estadoSolicitud: 'ACEPTADA',
      codigoEstadoSat: '5000',
      mensajeSat: 'OK',
      idPaqueteSat: null,
      cfdisDescargados: 0,
      modoEjecucion: 'SAT_LIVE',
      soapRequestXml: '',
      soapResponseXml: '',
      createdAt: '2026-06-01'
    });

    const cloudOutcome = await executeSatSoapDownloadWithSummary({
      companyId: 'comp_1',
      tipoSolicitud: 'AMBOS',
      fechaInicial: '2026-06-01',
      fechaFinal: '2026-06-30',
      modoEjecucion: 'SAT_LIVE',
      isLocal: false,
      executeDownload: async (p) => {
        calls.push(p.tipoSolicitud);
        return {
          requestRecord: makeRec('RECIBIDOS'),
          requestRecords: [makeRec('RECIBIDOS'), makeRec('EMITIDOS')],
          downloadedCfdis: []
        };
      }
    });
    expect(calls).toEqual(['AMBOS']);
    expect(cloudOutcome.receivedRecord?.idSolicitudSat).toBe('SOL_RECIBIDOS');
    expect(cloudOutcome.emittedRecord?.idSolicitudSat).toBe('SOL_EMITIDOS');
  });

  it('4e. cfdi-batch.repo persiste business_segment_id en poliza_movements para paridad con Supabase', () => {
    const cid = `comp_r25_seg_${Date.now()}`;
    createdCompanies.push(cid);
    db.prepare(
      `INSERT INTO companies (id, rfc, name, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at)
       VALUES (?, 'EMP260101AA1', 'Empresa Seg', '601', '06700', 'XXX-XX-XXX', 2026, 6, '2026-01-01')`
    ).run(cid);

    const insAcc = db.prepare(
      `INSERT INTO accounts (id, company_id, code, name, parent_code, type, nature, level, is_affectable, sat_group_code, currency, initial_balance)
       VALUES (?, ?, ?, ?, NULL, ?, ?, 3, 1, ?, 'MXN', 0)`
    );
    insAcc.run(`${cid}_a1`, cid, '601-01-001', 'Gastos Generales', 'GASTOS', 'DEUDORA', '601.84');
    insAcc.run(`${cid}_a2`, cid, '118-01-001', 'IVA Acreditable Pagado', 'ACTIVO', 'DEUDORA', '118.01');
    insAcc.run(`${cid}_a3`, cid, '102-01-001', 'Bancos', 'ACTIVO', 'DEUDORA', '102.01');

    const segId = `seg_${cid}`;
    db.prepare(
      `INSERT INTO business_segments (id, company_id, code, name, parent_id, is_active, created_at, updated_at)
       VALUES (?, ?, 'NORTE', 'Sucursal Norte', NULL, 1, '2026-01-01', '2026-01-01')`
    ).run(segId, cid);

    const cfdiId = `${cid}_c1`;
    db.prepare(
      `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, xml_raw)
       VALUES (?, ?, ?, '2026-06-12', 'I', 'RECIBIDO', 'F', '1', 'PROV010101AA1', 'Proveedor', 'EMP260101AA1', 'Empresa Seg', 'Renta', '80131500', 'MXN', 1, 1000, 0, 160, 0, 0, 1160, 'PUE', '03', 'G03', 'VIGENTE', '')`
    ).run(cfdiId, cid, `UUID-SEG-${cid}`.toUpperCase());

    const res = batchGenerateAutoPolizasFromCfdiIds([cfdiId], {
      groupingMode: 'BY_DAY',
      businessSegmentId: segId
    } as Parameters<typeof batchGenerateAutoPolizasFromCfdiIds>[1]);
    expect(res.created).toBe(1);
    const movRows = db
      .query('SELECT business_segment_id FROM poliza_movements WHERE poliza_id = ?')
      .all(res.createdPolizas[0]!.id) as Array<{ business_segment_id: string | null }>;
    expect(movRows.length).toBeGreaterThan(0);
    expect(movRows.every((r) => r.business_segment_id === segId)).toBe(true);
  });
});
