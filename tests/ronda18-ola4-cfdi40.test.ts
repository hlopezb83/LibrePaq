import { describe, expect, test } from 'bun:test';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { findNodes } from '../src/shared/cfdi-xml-nodes';
import { parseCfdiPreview } from '../src/shared/cfdi-preview-parser';
import { parseCfdiFull } from '../supabase/functions/sat-soap-sync/cfdi-full-parser';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';
import { FISCAL_ACCOUNT_ROLES, SAFETY_BOUNDS } from '../src/shared/sat-constants';
import {
  validateRfcModulo11,
  calculateRfcCheckDigit,
  isValidRfcCalendarDate
} from '../src/shared/engine/rfc-validator';
import { CompanyPayloadSchema } from '../src/server/validators';
import {
  CFDI_FORMA_PAGO_FILTERS,
  CFDI_TIPO_FILTERS,
  filterCfdis
} from '../src/lib/services/cfdi-filter';
import type { CfdiDocument } from '../src/shared/types';

function makeValidRfc(prefix12Or11: string): string {
  const check = calculateRfcCheckDigit(prefix12Or11);
  return `${prefix12Or11}${check ?? '0'}`;
}

describe('Ronda 18 Ola 4: CFDI 4.0, Carta Porte 3.1, Catálogos y RFC Calendario', () => {
  test('1. Extrae informacionGlobal, exportacion (01-04) y cartaPorte (IdCCP CCC) en todos los parsers', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:cartaporte31="http://www.sat.gob.mx/CartaPorte31" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="T" Folio="901" Fecha="2026-06-15T10:00:00" SubTotal="0" Moneda="XXX" Total="0" TipoDeComprobante="T" Exportacion="02" LugarExpedicion="64000">
  <cfdi:InformacionGlobal Periodicidad="01" Meses="06" Año="2026"/>
  <cfdi:Emisor Rfc="XAXX010101000" Nombre="TRANSPORTES DEMO SA" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="PUBLICO EN GENERAL" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="616" UsoCFDI="S01"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="78101800" Cantidad="1" ClaveUnidad="E48" Descripcion="Flete" ValorUnitario="0" Importe="0" ObjetoImp="01"/>
  </cfdi:Conceptos>
  <cfdi:Complemento>
    <cartaporte31:CartaPorte Version="3.1" IdCCP="CCC12345-6789-4ABC-8DEF-1234567890AB" TranspInternac="Sí" TotalDistRec="425.75"/>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="A1B2C3D4-E5F6-4789-ABCD-112233445566" FechaTimbrado="2026-06-15T10:01:00" RfcProvCertif="SAT970701NN3" SelloCFD="abc" NoCertificadoSAT="00001000000504465028"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

    const parsed = parseCfdiXmlString(xml, { requireStamp: true });
    expect(parsed.exportacion).toBe('02');
    expect(parsed.informacionGlobal).toEqual({
      periodicidad: '01',
      meses: '06',
      anio: '2026'
    });
    expect(parsed.cartaPorte).toEqual({
      version: '3.1',
      idCcp: 'CCC12345-6789-4ABC-8DEF-1234567890AB',
      idCcpValid: true,
      transpInternac: 'Sí',
      totalDistRec: 425.75
    });

    const full = parseCfdiFull(xml);
    expect(full?.exportacion).toBe('02');
    expect(full?.informacionGlobal).toEqual({
      periodicidad: '01',
      meses: '06',
      anio: '2026'
    });
    expect(full?.cartaPorte?.idCcpValid).toBe(true);
    expect(full?.cartaPorte?.totalDistRec).toBe(425.75);

    const preview = parseCfdiPreview({
      id: '1',
      companyId: 'c1',
      uuid: 'A1B2C3D4-E5F6-4789-ABCD-112233445566',
      fecha: '2026-06-15',
      tipoComprobante: 'T',
      direction: 'EMITIDO',
      serie: 'T',
      folio: '901',
      emisorRfc: 'XAXX010101000',
      emisorNombre: 'TRANSPORTES DEMO SA',
      receptorRfc: 'XAXX010101000',
      receptorNombre: 'PUBLICO EN GENERAL',
      conceptoPrincipal: 'Flete',
      claveProdServ: '78101800',
      moneda: 'XXX',
      tipoCambio: 1,
      subtotal: 0,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 0,
      metodoPago: 'PUE',
      formaPago: '99',
      usoCfdi: 'S01',
      statusSat: 'VIGENTE',
      polizaId: null,
      xmlRaw: xml
    });
    expect(preview.comprobante.exportacion).toBe('02');
    expect(preview.informacionGlobal?.anio).toBe('2026');
    expect(preview.cartaPorte?.idCcpValid).toBe(true);

    const invalidIdCcpXml = xml.replace('CCC12345-6789-4ABC-8DEF-1234567890AB', 'BAD12345-6789-4ABC-8DEF-1234567890AB');
    const parsedInvalid = parseCfdiXmlString(invalidIdCcpXml);
    expect(parsedInvalid.cartaPorte?.idCcpValid).toBe(false);
  });

  test('2. filterCfdis incluye Tipo T y Formas de Pago 02, 17, 28, 30, 31', () => {
    expect(CFDI_TIPO_FILTERS.some((f) => f.id === 'T')).toBe(true);
    for (const fp of ['02', '17', '28', '30', '31'] as const) {
      expect(CFDI_FORMA_PAGO_FILTERS.some((f) => f.id === fp)).toBe(true);
    }

    const baseDoc: CfdiDocument = {
      id: 'd1',
      companyId: 'c1',
      uuid: 'U1',
      fecha: '2026-06-10',
      tipoComprobante: 'T',
      direction: 'EMITIDO',
      serie: 'T',
      folio: '1',
      emisorRfc: 'XAXX010101000',
      emisorNombre: 'Emisor',
      receptorRfc: 'XAXX010101000',
      receptorNombre: 'Receptor',
      conceptoPrincipal: 'Traslado',
      claveProdServ: '78101800',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 0,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 0,
      metodoPago: 'PUE',
      formaPago: '28',
      usoCfdi: 'S01',
      statusSat: 'VIGENTE',
      polizaId: null,
      xmlRaw: ''
    };
    const res = filterCfdis([baseDoc], 'ALL', 'T', '', 'CURRENT', '2026-06', 'ALL', 'ALL', '28');
    expect(res).toHaveLength(1);
  });

  test('3. Lanza error explícito cuando XML excede MAX_XML_CONCEPTOS o MAX_XML_TAGS', () => {
    const manyConceptos = Array.from({ length: SAFETY_BOUNDS.MAX_XML_CONCEPTOS + 1 }, (_, i) => (
      `<cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="E48" Descripcion="Item ${i}" ValorUnitario="1" Importe="1" ObjetoImp="01"/>`
    )).join('');
    const bigConceptosXml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Fecha="2026-06-15T10:00:00" SubTotal="1001" Total="1001" TipoDeComprobante="I" Moneda="MXN">
  <cfdi:Emisor Rfc="XAXX010101000" Nombre="E" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="R" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="G03"/>
  <cfdi:Conceptos>${manyConceptos}</cfdi:Conceptos>
</cfdi:Comprobante>`;

    expect(() => parseCfdiXmlString(bigConceptosXml)).toThrow(/MAX_CONCEPTOS|MAX_XML_CONCEPTOS/i);

    const manyTagsObj = {
      Concepto: Array.from({ length: SAFETY_BOUNDS.MAX_XML_TAGS + 1 }, () => ({ '@_ClaveProdServ': '01010101' }))
    };
    expect(() => findNodes(manyTagsObj, 'Concepto')).toThrow(/MAX_TAGS|MAX_XML_TAGS/i);
  });

  test('4. GASTO_NO_DEDUCIBLE es 601.74 y buildCfdi40Xml calcula Base = subtotal - descuento, FormaPago 99 en PPD e ImpuestosDR/P en Tipo P', () => {
    expect(FISCAL_ACCOUNT_ROLES.GASTO_NO_DEDUCIBLE.satGroupCode).toBe('601.74');

    const xmlPpd = buildCfdi40Xml({
      uuid: '11111111-1111-4111-8111-111111111111',
      fecha: '2026-06-15',
      tipoComprobante: 'I',
      serie: 'F',
      folio: '10',
      emisorRfc: 'XAXX010101000',
      emisorNombre: 'Emisor',
      receptorRfc: 'XAXX010101000',
      receptorNombre: 'Receptor',
      conceptoPrincipal: 'Servicio',
      claveProdServ: '80101500',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 1000,
      descuento: 100,
      ivaTrasladado: 144,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1044,
      metodoPago: 'PPD',
      formaPago: '03',
      usoCfdi: 'G03'
    });
    expect(xmlPpd).toContain('FormaPago="99"');
    expect(xmlPpd).toContain('Base="900.00"');
    expect(xmlPpd).toContain('Descuento="100.00"');

    const xmlPago = buildCfdi40Xml({
      uuid: '22222222-2222-4222-8222-222222222222',
      fecha: '2026-06-20',
      tipoComprobante: 'P',
      serie: 'P',
      folio: '20',
      emisorRfc: 'XAXX010101000',
      emisorNombre: 'Emisor',
      receptorRfc: 'XAXX010101000',
      receptorNombre: 'Receptor',
      conceptoPrincipal: 'Pago',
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
      usoCfdi: 'CP01'
    });
    expect(xmlPago).toContain('<pago20:ImpuestosDR>');
    expect(xmlPago).toContain('<pago20:TrasladoDR BaseDR="1000.00"');
    expect(xmlPago).toContain('<pago20:ImpuestosP>');
    expect(xmlPago).toContain('<pago20:TrasladoP BaseP="1000.00"');
  });

  test('5. validateRfcModulo11 y CompanyPayloadSchema validan fechas calendario reales (bisiestos) y modo estricto XML', () => {
    expect(isValidRfcCalendarDate('240229')).toBe(true); // 2024 bisiesto
    expect(isValidRfcCalendarDate('000229')).toBe(true); // 2000 bisiesto
    expect(isValidRfcCalendarDate('230229')).toBe(false); // 2023 no bisiesto
    expect(isValidRfcCalendarDate('240431')).toBe(false); // Abril tiene 30 días
    expect(isValidRfcCalendarDate('241301')).toBe(false); // Mes 13 inválido

    const rfcLeap = makeValidRfc('ABCD240229AB');
    const rfcNonLeap = makeValidRfc('ABCD230229AB');
    expect(validateRfcModulo11(rfcLeap).isValidFormat).toBe(true);
    expect(validateRfcModulo11(rfcLeap).isValidCheckDigit).toBe(true);
    expect(validateRfcModulo11(rfcNonLeap).isValidFormat).toBe(false);

    const rfcWithHyphen = `${rfcLeap.slice(0, 4)}-${rfcLeap.slice(4, 10)}-${rfcLeap.slice(10)}`;
    expect(validateRfcModulo11(rfcWithHyphen).isValidFormat).toBe(true);
    expect(validateRfcModulo11(rfcWithHyphen, { strict: true }).isValidFormat).toBe(false);
    expect(validateRfcModulo11(rfcLeap, { strict: true }).isValidFormat).toBe(true);

    expect(CompanyPayloadSchema.safeParse({ name: 'Empresa Demo', rfc: rfcLeap }).success).toBe(true);
    expect(CompanyPayloadSchema.safeParse({ name: 'Empresa Demo', rfc: rfcNonLeap }).success).toBe(false);
    expect(CompanyPayloadSchema.safeParse({ name: 'Empresa Demo', rfc: rfcWithHyphen }).success).toBe(false);
  });
});
