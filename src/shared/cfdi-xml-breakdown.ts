import type { CfdiTaxBreakdown } from './types';
import { findNode, findNodes, getAttr, round2, type XmlNode } from './cfdi-xml-nodes';

export function extractCfdiTaxBreakdown(
  doc: XmlNode,
  subtotalFallback: number,
  ivaFallback: number
): CfdiTaxBreakdown {
  const comprobanteNode = findNode(doc, 'Comprobante') ?? doc;
  const directImpuestosRaw = comprobanteNode['Impuestos'];
  const globalImpuestos: XmlNode | null = Array.isArray(directImpuestosRaw)
    ? ((directImpuestosRaw[directImpuestosRaw.length - 1] as XmlNode) ?? null)
    : directImpuestosRaw && typeof directImpuestosRaw === 'object'
      ? (directImpuestosRaw as XmlNode)
      : null;

  const conceptosNode = comprobanteNode['Conceptos'] ?? doc['Conceptos'];
  const conceptos = conceptosNode ? findNodes(conceptosNode, 'Concepto') : [];
  const rootTraslados = globalImpuestos ? findNodes(globalImpuestos, 'Traslado') : [];
  const conceptTraslados =
    rootTraslados.length > 0
      ? []
      : (conceptosNode ? findNodes(conceptosNode, 'Impuestos') : []).flatMap((ci) =>
          findNodes(ci, 'Traslado')
        );
  const traslados = rootTraslados.length > 0 ? rootTraslados : conceptTraslados;

  let base16 = 0;
  let iva16 = 0;
  let base8 = 0;
  let iva8 = 0;
  let base0 = 0;
  let baseExento = 0;
  let baseNoObjeto = 0;
  let ieps = 0;

  for (const t of traslados) {
    const imp = getAttr(t, 'Impuesto');
    const factor = getAttr(t, 'TipoFactor');
    const tasa = parseFloat(getAttr(t, 'TasaOCuota') || '0') || 0;
    const base = parseFloat(getAttr(t, 'Base') || '0') || 0;
    const importe = parseFloat(getAttr(t, 'Importe') || '0') || 0;
    if (imp === '003') {
      ieps += importe;
    } else if (imp === '002' || !imp) {
      if (factor === 'Exento') {
        baseExento += base;
      } else if (Math.abs(tasa - 0.16) < 0.005) {
        iva16 += importe;
        base16 += base > 0 ? base : importe / 0.16;
      } else if (Math.abs(tasa - 0.08) < 0.005) {
        iva8 += importe;
        base8 += base > 0 ? base : importe / 0.08;
      } else if (factor === 'Tasa' && tasa === 0) {
        base0 += base;
      } else if (importe > 0) {
        iva16 += importe;
        base16 += base > 0 ? base : importe / 0.16;
      }
    }
  }

  const hasRootExento = rootTraslados.some(
    (t) => (getAttr(t, 'Impuesto') === '002' || !getAttr(t, 'Impuesto')) && getAttr(t, 'TipoFactor') === 'Exento'
  );
  const hasRootBase0 = base0 > 0;
  let firstObjetoImp: string | undefined;
  for (const c of conceptos) {
    const obj = getAttr(c, 'ObjetoImp');
    if (!firstObjetoImp && obj) firstObjetoImp = obj;
    const cTraslados = findNodes(c, 'Traslado');
    const netImp = Math.max(
      0,
      (parseFloat(getAttr(c, 'Importe') || '0') || 0) - (parseFloat(getAttr(c, 'Descuento') || '0') || 0)
    );
    if (obj === '01' && cTraslados.length === 0) {
      baseNoObjeto += netImp;
    } else if ((obj === '03' || obj === '04') && cTraslados.length === 0) {
      baseExento += netImp;
    } else if (cTraslados.length > 0 && cTraslados.every((ct) => getAttr(ct, 'Impuesto') === '003')) {
      baseExento += netImp;
    } else if (rootTraslados.length > 0 && cTraslados.length > 0) {
      for (const ct of cTraslados) {
        const ctImp = getAttr(ct, 'Impuesto');
        if (ctImp !== '002' && ctImp !== '') continue;
        const ctFactor = getAttr(ct, 'TipoFactor');
        const ctTasa = parseFloat(getAttr(ct, 'TasaOCuota') || '0') || 0;
        const ctBase = parseFloat(getAttr(ct, 'Base') || '0') || 0;
        if (!hasRootExento && ctFactor === 'Exento') {
          baseExento += ctBase || netImp;
        } else if (!hasRootBase0 && ctFactor === 'Tasa' && ctTasa === 0) {
          base0 += ctBase || netImp;
        }
      }
    }
  }

  if (base16 === 0 && iva16 === 0 && base8 === 0 && iva8 === 0 && base0 === 0 && baseExento === 0 && baseNoObjeto === 0) {
    const netSub = Math.max(0, subtotalFallback);
    if (ivaFallback > 0) {
      const ratio = netSub > 0 ? ivaFallback / netSub : 0.16;
      if (Math.abs(ratio - 0.08) < 0.015) {
        base8 = netSub;
        iva8 = ivaFallback;
      } else {
        base16 = netSub;
        iva16 = ivaFallback;
      }
    } else if (netSub > 0) {
      // Ronda 16 (P2-06): solo IEPS (003) sin IVA -> la base no es objeto de IVA (exenta).
      const onlyIeps =
        traslados.length > 0 && traslados.every((t) => getAttr(t, 'Impuesto') === '003');
      if (firstObjetoImp === '01') baseNoObjeto = netSub;
      else if (onlyIeps || firstObjetoImp === '03' || firstObjetoImp === '04') baseExento = netSub;
      else base0 = netSub;
    }
  }

  const localRetenido = findNodes(comprobanteNode, 'RetencionesLocales').reduce(
    (sum, n) => sum + (parseFloat(getAttr(n, 'Importe') || '0') || 0),
    0
  );
  const localTrasladado = findNodes(comprobanteNode, 'TrasladosLocales').reduce(
    (sum, n) => sum + (parseFloat(getAttr(n, 'Importe') || '0') || 0),
    0
  );

  return {
    base16: round2(base16),
    iva16: round2(iva16),
    base8: round2(base8),
    iva8: round2(iva8),
    base0: round2(base0),
    baseExento: round2(baseExento),
    ...(baseNoObjeto > 0 ? { baseNoObjeto: round2(baseNoObjeto) } : {}),
    ieps: round2(ieps),
    ...(firstObjetoImp ? { objetoImp: firstObjetoImp } : {}),
    ...(localRetenido > 0 ? { localRetenido: round2(localRetenido) } : {}),
    ...(localTrasladado > 0 ? { localTrasladado: round2(localTrasladado) } : {})
  } as CfdiTaxBreakdown & { baseNoObjeto?: number; localRetenido?: number; localTrasladado?: number };
}
