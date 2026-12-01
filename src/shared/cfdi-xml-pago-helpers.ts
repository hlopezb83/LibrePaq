import { findNodes, getAttr, type XmlNode } from './cfdi-xml-nodes';

export interface ExplicitTaxAccum {
  hasExplicit: boolean;
  base16: number;
  iva16: number;
  base8: number;
  iva8: number;
  base0: number;
  baseExento: number;
  ieps: number;
  isrRet: number;
  ivaRet: number;
}

export function hasExentoTrasladoDr(dr: XmlNode): boolean {
  return findNodes(dr, 'TrasladoDR').some(
    (t) => (getAttr(t, 'TipoFactorDR') || getAttr(t, 'TipoFactor')) === 'Exento'
  );
}

export function collectExplicitNodeTaxes(
  pagoGroups: Array<{
    pNode: XmlNode | null;
    pagoMoneda: string;
    pagoTipoCambio: number;
    drNodes: XmlNode[];
  }>,
  headerMoneda: string
): ExplicitTaxAccum {
  const acc: ExplicitTaxAccum = {
    hasExplicit: false,
    base16: 0,
    iva16: 0,
    base8: 0,
    iva8: 0,
    base0: 0,
    baseExento: 0,
    ieps: 0,
    isrRet: 0,
    ivaRet: 0
  };
  const accumTraslados = (nodes: XmlNode[], factorMult: number) => {
    for (const t of nodes) {
      acc.hasExplicit = true;
      const imp = getAttr(t, 'ImpuestoP') || getAttr(t, 'ImpuestoDR') || getAttr(t, 'Impuesto');
      const factor = getAttr(t, 'TipoFactorP') || getAttr(t, 'TipoFactorDR') || getAttr(t, 'TipoFactor');
      const tasa = parseFloat(getAttr(t, 'TasaOCuotaP') || getAttr(t, 'TasaOCuotaDR') || getAttr(t, 'TasaOCuota') || '0') || 0;
      const base = (parseFloat(getAttr(t, 'BaseP') || getAttr(t, 'BaseDR') || getAttr(t, 'Base') || '0') || 0) * factorMult;
      const importe = (parseFloat(getAttr(t, 'ImporteP') || getAttr(t, 'ImporteDR') || getAttr(t, 'Importe') || '0') || 0) * factorMult;
      if (imp === '003') {
        if (importe > 0) acc.ieps += importe;
        continue;
      }
      if (imp !== '002' && imp !== '') continue;
      if (factor === 'Exento') {
        acc.baseExento += base;
      } else if (Math.abs(tasa - 0.16) < 0.005) {
        acc.iva16 += importe;
        acc.base16 += base > 0 ? base : importe / 0.16;
      } else if (Math.abs(tasa - 0.08) < 0.005) {
        acc.iva8 += importe;
        acc.base8 += base > 0 ? base : importe / 0.08;
      } else if (factor === 'Tasa' && tasa === 0) {
        acc.base0 += base;
      } else if (importe > 0) {
        acc.iva16 += importe;
        acc.base16 += base > 0 ? base : importe / 0.16;
      }
    }
  };
  const accumRetenciones = (nodes: XmlNode[], factorMult: number) => {
    for (const r of nodes) {
      const imp = getAttr(r, 'ImpuestoP') || getAttr(r, 'ImpuestoDR') || getAttr(r, 'Impuesto');
      const importe = (parseFloat(getAttr(r, 'ImporteP') || getAttr(r, 'ImporteDR') || getAttr(r, 'Importe') || '0') || 0) * factorMult;
      if (imp === '001') acc.isrRet += importe;
      else if (imp === '002') acc.ivaRet += importe;
    }
  };
  const resolveDrMult = (dr: XmlNode, pagoMoneda: string, pagoMult: number) => {
    const monedaDr = (getAttr(dr, 'MonedaDR') || pagoMoneda).toUpperCase();
    const rawEq = getAttr(dr, 'EquivalenciaDR') || getAttr(dr, 'TipoCambioDR');
    const eqDr = rawEq ? parseFloat(rawEq) : NaN;
    const isInvalidMxnEq =
      monedaDr === 'MXN' &&
      headerMoneda === 'MXN' &&
      pagoMoneda !== 'MXN' &&
      (!Number.isFinite(eqDr) || eqDr <= 0 || Math.abs(eqDr - 1) < 1e-6);
    if (isInvalidMxnEq) return 1;
    const drToPago = Number.isFinite(eqDr) && eqDr > 0 && pagoMoneda !== monedaDr ? 1 / eqDr : 1;
    return drToPago * pagoMult;
  };

  for (const g of pagoGroups) {
    if (!g.pNode) continue;
    const mult = headerMoneda === 'MXN' && g.pagoMoneda !== 'MXN' ? g.pagoTipoCambio : 1;
    const pTras = [...findNodes(g.pNode, 'TrasladoP'), ...findNodes(g.pNode, 'Traslado')];
    if (pTras.length > 0) {
      accumTraslados(pTras, mult);
    } else if (g.drNodes.length > 0) {
      for (const dr of g.drNodes) {
        accumTraslados(findNodes(dr, 'TrasladoDR'), resolveDrMult(dr, g.pagoMoneda, mult));
      }
    } else {
      accumTraslados(findNodes(g.pNode, 'TrasladoDR'), mult);
    }

    const pRet = [...findNodes(g.pNode, 'RetencionP'), ...findNodes(g.pNode, 'Retencion')];
    if (pRet.length > 0) {
      accumRetenciones(pRet, mult);
    } else if (g.drNodes.length > 0) {
      for (const dr of g.drNodes) {
        accumRetenciones(findNodes(dr, 'RetencionDR'), resolveDrMult(dr, g.pagoMoneda, mult));
      }
    } else {
      accumRetenciones(findNodes(g.pNode, 'RetencionDR'), mult);
    }
  }
  return acc;
}
