import { findNodes, getAttr, round2, type XmlNode } from './cfdi-xml-nodes';

interface CfdiPreviewDrTaxItem {
  tipo: 'Traslado' | 'Retencion';
  impuesto: string;
  base: number;
  tipoFactor: string;
  tasaOCuota: string;
  importe: number;
}

export interface CfdiPreviewDoctoRelacionado {
  idDocumento: string;
  serie: string;
  folio: string;
  monedaDr: string;
  equivalenciaDr: string;
  numParcialidad: string;
  impSaldoAnt: number;
  impPagado: number;
  impSaldoInsoluto: number;
  objetoImpDr?: string;
  impuestosDr?: CfdiPreviewDrTaxItem[];
}

export interface CfdiPreviewPagoItem {
  fechaPago: string;
  formaDePagoP: string;
  monedaP: string;
  tipoCambioP: string;
  monto: number;
  numOperacion: string;
  doctosRelacionados: CfdiPreviewDoctoRelacionado[];
}

export function parseNum(raw: string, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function impuestosDocumento(doc: XmlNode, tipo: CfdiPreviewDrTaxItem['tipo']): CfdiPreviewDrTaxItem[] {
  return findNodes(doc, tipo + 'DR').map(node => ({
    tipo,
    impuesto: getAttr(node, 'ImpuestoDR') || (tipo === 'Traslado' ? '002' : '001'),
    base: round2(parseNum(getAttr(node, 'BaseDR'), 0)),
    tipoFactor: getAttr(node, 'TipoFactorDR') || 'Tasa',
    tasaOCuota: getAttr(node, 'TasaOCuotaDR'),
    importe: round2(parseNum(getAttr(node, 'ImporteDR'), 0))
  }));
}

export function extractPagosComplemento(comprobante: XmlNode): CfdiPreviewPagoItem[] | undefined {
  const pagoNodes = findNodes(comprobante, 'Pago');
  if (pagoNodes.length === 0) return undefined;
  return pagoNodes.map((p) => {
    const doctos = findNodes(p, 'DoctoRelacionado').map((d) => {
      const impuestosDr = [...impuestosDocumento(d, 'Traslado'), ...impuestosDocumento(d, 'Retencion')];
      const objetoImpDr = getAttr(d, 'ObjetoImpDR') || undefined;
      return {
        idDocumento: getAttr(d, 'IdDocumento').toUpperCase(),
        serie: getAttr(d, 'Serie'),
        folio: getAttr(d, 'Folio'),
        monedaDr: getAttr(d, 'MonedaDR') || 'MXN',
        equivalenciaDr: getAttr(d, 'EquivalenciaDR') || getAttr(d, 'TipoCambioDR') || '1',
        numParcialidad: getAttr(d, 'NumParcialidad') || '1',
        impSaldoAnt: round2(parseNum(getAttr(d, 'ImpSaldoAnt'), 0)),
        impPagado: round2(parseNum(getAttr(d, 'ImpPagado'), 0)),
        impSaldoInsoluto: round2(parseNum(getAttr(d, 'ImpSaldoInsoluto'), 0)),
        ...(objetoImpDr ? { objetoImpDr } : {}),
        ...(impuestosDr.length > 0 ? { impuestosDr } : {})
      };
    });
    return {
      fechaPago: getAttr(p, 'FechaPago'),
      formaDePagoP: getAttr(p, 'FormaDePagoP'),
      monedaP: getAttr(p, 'MonedaP') || 'MXN',
      tipoCambioP: getAttr(p, 'TipoCambioP') || '1',
      monto: round2(parseNum(getAttr(p, 'Monto'), 0)),
      numOperacion: getAttr(p, 'NumOperacion'),
      doctosRelacionados: doctos
    };
  });
}
