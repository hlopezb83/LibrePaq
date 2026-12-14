import { round2 } from './cfdi-xml-nodes';
import type { CfdiCartaPorte, CfdiDocument, CfdiInformacionGlobal } from './types';
import { type CfdiPreviewLocalTaxItem, type CfdiPreviewNomina, type CfdiPreviewPagoItem } from './cfdi-preview-complements';

export interface CfdiPreviewConcepto {
  claveProdServ: string; noIdentificacion: string; cantidad: number; claveUnidad: string;
  unidad: string; descripcion: string; valorUnitario: number; importe: number;
  descuento: number; objetoImp: string;
}

export interface CfdiPreviewTaxItem {
  base: number; impuesto: string; tipoFactor: string; tasaOCuota: string; importe: number;
}

export interface CfdiPreviewData {
  hasXmlRaw: boolean;
  comprobante: {
    version: string; serie: string; folio: string; fecha: string; formaPago: string;
    metodoPago: string; moneda: string; tipoCambio: string; subtotal: number;
    descuento: number; total: number; tipoDeComprobante: string; exportacion: string;
    lugarExpedicion: string; noCertificado: string; sello: string;
  };
  emisor: { rfc: string; nombre: string; regimenFiscal: string };
  receptor: {
    rfc: string; nombre: string; domicilioFiscalReceptor: string;
    regimenFiscalReceptor: string; usoCfdi: string;
  };
  conceptos: CfdiPreviewConcepto[];
  impuestos: {
    totalImpuestosTrasladados: number; totalImpuestosRetenidos: number;
    traslados: CfdiPreviewTaxItem[]; retenciones: CfdiPreviewTaxItem[];
    locales?: CfdiPreviewLocalTaxItem[];
  };
  timbre: {
    version: string; uuid: string; fechaTimbrado: string; rfcProvCertif: string;
    selloCfd: string; selloSat: string; noCertificadoSat: string;
  };
  pagos?: CfdiPreviewPagoItem[];
  nomina?: CfdiPreviewNomina;
  informacionGlobal?: CfdiInformacionGlobal;
  cartaPorte?: CfdiCartaPorte;
}

export function buildFallbackPreview(cfdi: CfdiDocument): CfdiPreviewData {
  const traslados: CfdiPreviewTaxItem[] =
    cfdi.ivaTrasladado > 0
      ? [{ base: cfdi.subtotal, impuesto: '002', tipoFactor: 'Tasa', tasaOCuota: '0.160000', importe: cfdi.ivaTrasladado }]
      : [];
  const retenciones: CfdiPreviewTaxItem[] = [];
  if (cfdi.isrRetenido > 0) retenciones.push({ base: cfdi.subtotal, impuesto: '001', tipoFactor: 'Tasa', tasaOCuota: '', importe: cfdi.isrRetenido });
  if (cfdi.ivaRetenido > 0) retenciones.push({ base: cfdi.subtotal, impuesto: '002', tipoFactor: 'Tasa', tasaOCuota: '', importe: cfdi.ivaRetenido });

  return {
    hasXmlRaw: false,
    comprobante: {
      version: '4.0', serie: cfdi.serie, folio: cfdi.folio, fecha: cfdi.fecha,
      formaPago: cfdi.formaPago, metodoPago: cfdi.metodoPago, moneda: cfdi.moneda,
      tipoCambio: String(cfdi.tipoCambio), subtotal: cfdi.subtotal, descuento: cfdi.descuento || 0,
      total: cfdi.total, tipoDeComprobante: cfdi.tipoComprobante, exportacion: cfdi.exportacion || '01',
      lugarExpedicion: '', noCertificado: '', sello: ''
    },
    emisor: { rfc: cfdi.emisorRfc, nombre: cfdi.emisorNombre, regimenFiscal: '' },
    receptor: {
      rfc: cfdi.receptorRfc, nombre: cfdi.receptorNombre, domicilioFiscalReceptor: '',
      regimenFiscalReceptor: '', usoCfdi: cfdi.usoCfdi
    },
    conceptos: [{
      claveProdServ: cfdi.claveProdServ, noIdentificacion: '', cantidad: 1, claveUnidad: 'E48',
      unidad: 'Servicio', descripcion: cfdi.conceptoPrincipal, valorUnitario: cfdi.subtotal,
      importe: cfdi.subtotal, descuento: cfdi.descuento || 0, objetoImp: '02'
    }],
    impuestos: {
      totalImpuestosTrasladados: cfdi.ivaTrasladado,
      totalImpuestosRetenidos: round2((cfdi.isrRetenido || 0) + (cfdi.ivaRetenido || 0)),
      traslados,
      retenciones
    },
    timbre: {
      version: '1.1', uuid: cfdi.uuid, fechaTimbrado: '',
      rfcProvCertif: '', selloCfd: '', selloSat: '', noCertificadoSat: ''
    },
    ...(cfdi.informacionGlobal ? { informacionGlobal: cfdi.informacionGlobal } : {}),
    ...(cfdi.cartaPorte ? { cartaPorte: cfdi.cartaPorte } : {})
  };
}
