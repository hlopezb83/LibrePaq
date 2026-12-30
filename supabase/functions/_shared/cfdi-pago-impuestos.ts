import { acumularIva, nuevosTraslados } from './cfdi-impuestos.ts';
import type { ExplicitTaxAccum, XmlReader } from './cfdi-types.ts';

export interface PagoGroup<Node> {
  pNode: Node | null;
  pagoMoneda: string;
  pagoTipoCambio: number;
  fechaPago: string | null;
  drNodes: Node[];
}

export interface PagoReader<Node> extends XmlReader<Node> {
  taxNumber(node: Node, name: string): number;
  mode: 'app' | 'edge';
}

export function collectExplicitNodeTaxes<Node>(
  { findNodes, getAttr, taxNumber }: PagoReader<Node>,
  pagoGroups: readonly PagoGroup<Node>[],
  headerMoneda: string
): ExplicitTaxAccum {
  const acc: ExplicitTaxAccum = { hasExplicit: false, ...nuevosTraslados(), isrRet: 0, ivaRet: 0 };
  const accumTraslados = (nodes: Node[], factorMult: number) => {
    for (const t of nodes) {
      acc.hasExplicit = true;
      const imp = getAttr(t, 'ImpuestoP') || getAttr(t, 'ImpuestoDR') || getAttr(t, 'Impuesto');
      const factor = getAttr(t, 'TipoFactorP') || getAttr(t, 'TipoFactorDR') || getAttr(t, 'TipoFactor');
      const tasa = taxNumber(t, 'TasaOCuota');
      const base = taxNumber(t, 'Base') * factorMult;
      const importe = taxNumber(t, 'Importe') * factorMult;
      if (imp === '003') {
        if (importe > 0) acc.ieps += importe;
        continue;
      }
      if (imp === '002' || !imp) acumularIva(acc, factor, tasa, base, importe);
    }
  };
  const accumRetenciones = (nodes: Node[], factorMult: number) => {
    for (const r of nodes) {
      const imp = getAttr(r, 'ImpuestoP') || getAttr(r, 'ImpuestoDR') || getAttr(r, 'Impuesto');
      const importe = taxNumber(r, 'Importe') * factorMult;
      if (imp === '001') acc.isrRet += importe;
      else if (imp === '002') acc.ivaRet += importe;
    }
  };
  const resolveDrMult = (dr: Node, pagoMoneda: string, pagoMult: number) => {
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
