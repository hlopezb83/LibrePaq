import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';
import { buildRelatedCfdiOverridesFromRows } from '../src/shared/engine/auto-poliza-related';
import { assertRelatedCfdiAllowedForPoliza } from '../src/shared/engine/auto-poliza-related-guard';
import { validateCfdi40CrossChecks } from '../src/shared/catalogs/sat-cfdi40-validation';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';
import { handleVerifyBatch } from '../supabase/functions/sat-status-verify/handlers';
import type { CfdiDocument } from '../src/shared/types';

function makeBaseCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi-test-1',
    companyId: 'comp-1',
    uuid: 'AAAAAAAA-1111-4111-8111-111111111111',
    fecha: '2026-06-15',
    tipoComprobante: 'E',
    direction: 'RECIBIDO',
    serie: 'NC',
    folio: '1',
    emisorRfc: 'AAA010101AAA',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'BBB010101BBB',
    receptorNombre: 'Empresa SA',
    conceptoPrincipal: 'Devolución',
    claveProdServ: '84111506',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 100,
    descuento: 0,
    ivaTrasladado: 16,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 116,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G02',
    uuidRelacionado: null,
    statusSat: 'VIGENTE',
    validacionEfos: 'LIMPIO',
    polizaId: null,
    deductiblePct: 100,
    isForeignNoCfdi: false,
    xmlRaw: '',
    ...overrides
  };
}

describe('Ronda 30 Ola 3 — REP 2.0, NC Guards, CFDI 4.0 & Verify Handlers', () => {
  it('1a. [AUD-AL-01] REP 2.0 no duplica baseExento cuando Totales@TotalTrasladosBaseIVAExento > 0 o TrasladoDR Exento existe', () => {
    const xmlWithTotalesExento = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-06-15T12:00:00" SubTotal="0" Moneda="XXX" Total="0" TipoDeComprobante="P" Exportacion="01" LugarExpedicion="64000">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Receptor" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="CP01"/>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Totales TotalTrasladosBaseIVAExento="500.00" MontoTotalPagos="500.00"/>
      <pago20:Pago FechaPago="2026-06-15T12:00:00" FormaDePagoP="03" MonedaP="MXN" TipoCambioP="1" Monto="500.00">
        <pago20:DoctoRelacionado IdDocumento="11111111-1111-4111-8111-111111111111" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="500.00" ImpPagado="500.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="03"/>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="22222222-2222-4222-8222-222222222222" FechaTimbrado="2026-06-15T12:05:00" RfcProvCertif="SAT970701NN3" SelloCFD="abc" NoCertificadoSAT="00001000000504465028"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const client1 = parseCfdiXmlString(xmlWithTotalesExento);
    expect(client1.taxBreakdown?.baseExento).toBe(500);
    expect(client1.subtotal).toBe(500);

    const server1 = parseCfdiFull(xmlWithTotalesExento)!;
    expect(server1.taxBreakdown?.baseExento).toBe(500);
    expect(server1.subtotal).toBe(500);

    const xmlWithTrasladoDrExentoOnly = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-06-15T12:00:00" SubTotal="0" Moneda="XXX" Total="0" TipoDeComprobante="P" Exportacion="01" LugarExpedicion="64000">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Receptor" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="CP01"/>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Totales MontoTotalPagos="300.00"/>
      <pago20:Pago FechaPago="2026-06-15T12:00:00" FormaDePagoP="03" MonedaP="MXN" TipoCambioP="1" Monto="300.00">
        <pago20:DoctoRelacionado IdDocumento="11111111-1111-4111-8111-111111111111" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="300.00" ImpPagado="300.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="03">
          <pago20:ImpuestosDR>
            <pago20:TrasladosDR>
              <pago20:TrasladoDR BaseDR="300.00" ImpuestoDR="002" TipoFactorDR="Exento"/>
            </pago20:TrasladosDR>
          </pago20:ImpuestosDR>
        </pago20:DoctoRelacionado>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="33333333-3333-4333-8333-333333333333" FechaTimbrado="2026-06-15T12:05:00" RfcProvCertif="SAT970701NN3" SelloCFD="abc" NoCertificadoSAT="00001000000504465028"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const client2 = parseCfdiXmlString(xmlWithTrasladoDrExentoOnly);
    expect(client2.taxBreakdown?.baseExento).toBe(300);
    expect(client2.subtotal).toBe(300);

    const server2 = parseCfdiFull(xmlWithTrasladoDrExentoOnly)!;
    expect(server2.taxBreakdown?.baseExento).toBe(300);
    expect(server2.subtotal).toBe(300);
  });

  it('1b. [AUD-AL-01] REP 2.0 desacopla fallback de retenciones ISR e IVA cuando solo uno viene en Totales', () => {
    const xmlRet = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-06-15T12:00:00" SubTotal="0" Moneda="XXX" Total="0" TipoDeComprobante="P" Exportacion="01" LugarExpedicion="64000">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="BBB010101BBB" Nombre="Receptor" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="CP01"/>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Totales TotalRetencionesISR="100.00" TotalTrasladosBaseIVA16="1000.00" TotalTrasladosImpuestoIVA16="160.00" MontoTotalPagos="953.33"/>
      <pago20:Pago FechaPago="2026-06-15T12:00:00" FormaDePagoP="03" MonedaP="MXN" TipoCambioP="1" Monto="953.33">
        <pago20:DoctoRelacionado IdDocumento="11111111-1111-4111-8111-111111111111" MonedaDR="MXN" EquivalenciaDR="1" NumParcialidad="1" ImpSaldoAnt="953.33" ImpPagado="953.33" ImpSaldoInsoluto="0.00" ObjetoImpDR="02"/>
        <pago20:ImpuestosP>
          <pago20:RetencionesP>
            <pago20:RetencionP ImpuestoP="001" ImporteP="100.00"/>
            <pago20:RetencionP ImpuestoP="002" ImporteP="106.67"/>
          </pago20:RetencionesP>
        </pago20:ImpuestosP>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="44444444-4444-4444-8444-444444444444" FechaTimbrado="2026-06-15T12:05:00" RfcProvCertif="SAT970701NN3" SelloCFD="abc" NoCertificadoSAT="00001000000504465028"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const client = parseCfdiXmlString(xmlRet);
    expect(client.isrRetenido).toBe(100);
    expect(client.ivaRetenido).toBe(106.67);

    const server = parseCfdiFull(xmlRet)!;
    expect(server.isrRetenido).toBe(100);
    expect(server.ivaRetenido).toBe(106.67);
  });

  it('1c. [AUD-ME-04] cfdi-full-parser impone MAX_XML_TAGS = 2500 en parseXmlTree', () => {
    const manyTags = Array.from({ length: 2510 }, (_, i) => `<cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" Descripcion="Item ${i}" ValorUnitario="1" Importe="1"/>`).join('');
    const bigXml = `<?xml version="1.0"?><cfdi:Comprobante Version="4.0"><cfdi:Conceptos>${manyTags}</cfdi:Conceptos></cfdi:Comprobante>`;
    expect(() => parseCfdiFull(bigXml)).toThrow(/CFDI_XML_MAX_TAGS_EXCEEDED/);
  });

  it('2a. [AUD-AL-06] buildRelatedCfdiOverridesFromRows calcula saldoInsolutoMxn real y bloquea NC en factura 100% liquidada', () => {
    const u1 = '11111111-1111-4111-8111-111111111111';
    const overrides = buildRelatedCfdiOverridesFromRows(
      [{ uuid: u1, status_sat: 'VIGENTE', moneda: 'MXN', total: 1160 }],
      'E',
      1,
      [
        {
          uuid: 'REP-1',
          tipo_comprobante: 'P',
          status_sat: 'VIGENTE',
          moneda: 'MXN',
          total: 1000,
          related_docs: JSON.stringify([{ idDocumento: u1, impPagado: 1000, numParcialidad: 1, impSaldoAnt: 1160, impSaldoInsoluto: 160 }])
        },
        {
          uuid: 'NC-PREV',
          tipo_comprobante: 'E',
          status_sat: 'VIGENTE',
          moneda: 'MXN',
          total: 160,
          uuid_relacionado: u1
        },
        {
          uuid: 'NC-CANCELLED',
          tipo_comprobante: 'E',
          status_sat: 'CANCELADO',
          moneda: 'MXN',
          total: 500,
          uuid_relacionado: u1
        }
      ]
    );

    expect(overrides.relatedDocsMetaByUuid?.[u1]?.saldoInsolutoMxn).toBe(0);

    const nc = makeBaseCfdi({ total: 50, uuidRelacionado: u1 });
    expect(() => assertRelatedCfdiAllowedForPoliza(nc, overrides)).toThrow(/NC_EXCEEDS_RELATED_BALANCE|supera el saldo insoluto/);
  });

  it('2b. [AUD-AL-07] Bloquea REP/NC multi-documento cuando al menos un CFDI relacionado está CANCELADO', () => {
    const u1 = '11111111-1111-4111-8111-111111111111';
    const u2 = '22222222-2222-4222-8222-222222222222';
    const mixed = buildRelatedCfdiOverridesFromRows(
      [
        { uuid: u1, status_sat: 'CANCELADO', moneda: 'MXN', total: 1000 },
        { uuid: u2, status_sat: 'VIGENTE', moneda: 'MXN', total: 500 }
      ],
      'P',
      2
    );
    expect(mixed.relatedStatusSat).toBe('CANCELADO');
    const rep = makeBaseCfdi({ tipoComprobante: 'P', uuidRelacionado: u1 });
    expect(() => assertRelatedCfdiAllowedForPoliza(rep, mixed)).toThrow(/CANCELADO/);
  });

  it('3a. [AUD-ME-05] sat-cfdi40-validation incluye 621 en PF deducciones y valida DomicilioFiscalReceptor, Exportacion e InformacionGlobal', () => {
    const ok621 = validateCfdi40CrossChecks({
      tipoComprobante: 'I',
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'D01',
      regimenFiscalReceptor: '621',
      domicilioFiscalReceptor: '64000',
      exportacion: '01'
    });
    expect(ok621).toEqual([]);

    const bad = validateCfdi40CrossChecks({
      tipoComprobante: 'I',
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'S01',
      receptorRfc: 'XAXX010101000',
      regimenFiscalReceptor: '616',
      domicilioFiscalReceptor: '6400',
      exportacion: '99',
      hasInformacionGlobal: false
    });
    const codes = bad.map((w) => w.code);
    expect(codes).toContain('INVALID_DOMICILIO_FISCAL_RECEPTOR');
    expect(codes).toContain('INVALID_EXPORTACION');
    expect(codes).toContain('GLOBAL_REQUIRES_INFORMACION_GLOBAL');
  });

  it('3b. [AUD-ME-05] CfdiFacturaTab solo invoca validateCfdi40CrossChecks cuando version === "4.0"', () => {
    const src = readFileSync(join(process.cwd(), 'src/views/cfdi/preview/CfdiFacturaTab.tsx'), 'utf8');
    expect(src).toContain("preview.comprobante.version === '4.0'");
  });

  it('3c. [AUD-ME-05] buildCfdi40Xml omite Descuento="0.00" y TotalImpuestosRetenidos="0.00" y usa TotalTrasladosBaseIVA0 en tasa 0%', () => {
    const xmlI = buildCfdi40Xml({
      uuid: '55555555-5555-4555-8555-555555555555',
      fecha: '2026-06-15',
      tipoComprobante: 'I',
      serie: 'A',
      folio: '1',
      emisorRfc: 'AAA010101AAA',
      emisorNombre: 'Emisor',
      receptorRfc: 'BBB010101BBB',
      receptorNombre: 'Receptor',
      conceptoPrincipal: 'Servicios',
      claveProdServ: '84111506',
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
      usoCfdi: 'G03'
    });
    expect(xmlI).not.toContain('Descuento="0.00"');
    expect(xmlI).not.toContain('TotalImpuestosRetenidos="0.00"');

    const xmlP0 = buildCfdi40Xml({
      uuid: '66666666-6666-4666-8666-666666666666',
      fecha: '2026-06-15',
      tipoComprobante: 'P',
      serie: 'P',
      folio: '1',
      emisorRfc: 'AAA010101AAA',
      emisorNombre: 'Emisor',
      receptorRfc: 'BBB010101BBB',
      receptorNombre: 'Receptor',
      conceptoPrincipal: 'Pago',
      claveProdServ: '84111506',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 1000,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1000,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'CP01'
    });
    expect(xmlP0).toContain('TotalTrasladosBaseIVA0="1000.00"');
    expect(xmlP0).not.toContain('TotalTrasladosBaseIVA16');
  });

  it('3d. [AUD-BA-01] sat-status-verify devuelve ok: false cuando falla sync_cfdi_sat_external_status en periodo cerrado', async () => {
    const fakeSupabase = {
      from: (table: string) => {
        if (table === 'cfdi_documents') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [
                    {
                      id: 'cfdi-1',
                      uuid: '77777777-7777-4777-8777-777777777777',
                      status_sat: 'VIGENTE',
                      poliza_id: null,
                      emisor_rfc: 'AAA010101AAA',
                      receptor_rfc: 'BBB010101BBB',
                      total: 116,
                      xml_raw: null,
                      tipo_comprobante: 'I',
                      fecha: '2026-01-15',
                      fecha_pago: null
                    }
                  ],
                  error: null
                })
              })
            })
          };
        }
        if (table === 'period_locks') {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({ data: [{ ejercicio: 2026, periodo: 1 }], error: null })
              })
            })
          };
        }
        return {};
      },
      rpc: async (fn: string) => fn === 'sat_prepare_manual' ? { data: 'manual' } : { error: { message: 'RPC failed' } }
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><ConsultaResponse xmlns="http://tempuri.org/"><ConsultaResult xmlns:a="http://schemas.datacontract.org/2004/07/Sat.Cfdi.Negocio.ConsultaCfdi.Servicio"><a:CodigoEstatus>S - Comprobante obtenido satisfactoriamente.</a:CodigoEstatus><a:EsCancelable>Cancelable con aceptación</a:EsCancelable><a:Estado>Cancelado</a:Estado><a:EstatusCancelacion>En proceso</a:EstatusCancelacion></ConsultaResult></ConsultaResponse></s:Body></s:Envelope>`,
        { status: 200 }
      )) as unknown as typeof fetch;

    try {
      const resp = await handleVerifyBatch(
        fakeSupabase as unknown as Parameters<typeof handleVerifyBatch>[0],
        {
          action: 'VERIFY_BATCH',
          companyId: 'comp-1',
          items: [{ cfdiId: 'cfdi-1', uuid: '77777777-7777-4777-8777-777777777777' }]
        },
        {}
      );
      const body = (await resp.json()) as { results: Array<{ ok: boolean; periodLocked?: boolean; updated?: boolean }> };
      expect(body.results).toHaveLength(1);
      expect(body.results[0]?.ok).toBe(false);
      expect(body.results[0]?.periodLocked).toBe(true);
      expect(body.results[0]?.updated).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
