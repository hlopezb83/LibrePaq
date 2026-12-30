import type { CfdiTaxBreakdown } from './cfdi-types.ts';
import { collectExplicitNodeTaxes, type PagoReader } from './cfdi-pago-impuestos.ts';
import { leerDocumentosDePago } from './cfdi-pago-documentos.ts';

export function leerPagos<Node>(
  reader: PagoReader<Node>, doc: Node, pagoTotales: Node | null, fallbackUuidRel: string | null
) {
  const { findNodes, getAttr, numAttr, round2 } = reader;
  const allPagos = findNodes(doc, 'Pago');
  const allDoctosRel = findNodes(doc, 'DoctoRelacionado');

  let hasInvalidPagoTc = false;
  const pagoGroups = (allPagos.length > 0 ? allPagos : [null]).map((pNode, idx) => {
    const rawMonedaP = getAttr(pNode, 'MonedaP').toUpperCase();
    const pagoMoneda = rawMonedaP && rawMonedaP !== 'XXX' ? rawMonedaP : 'MXN';
    const parsedTcP = parseFloat(getAttr(pNode, 'TipoCambioP') || '');
    if (pNode && rawMonedaP && rawMonedaP !== 'MXN' && rawMonedaP !== 'XXX' && (!Number.isFinite(parsedTcP) || parsedTcP <= 0)) {
      hasInvalidPagoTc = true;
    }
    const pagoTipoCambio =
      pagoMoneda === 'MXN' ? 1 : Number.isFinite(parsedTcP) && parsedTcP > 0 ? parsedTcP : 1;
    const monto = numAttr(pNode, 'Monto');
    const rawGroupFechaPago = getAttr(pNode, 'FechaPago');
    const groupFechaPago = rawGroupFechaPago ? rawGroupFechaPago.slice(0, 10) : null;
    const drNodes = pNode ? findNodes(pNode, 'DoctoRelacionado') : allDoctosRel;
    return {
      pNode,
      pagoMoneda,
      pagoTipoCambio,
      monto,
      fechaPago: groupFechaPago,
      drNodes: idx === 0 && pNode && drNodes.length === 0 ? allDoctosRel : drNodes
    };
  });

  const firstPago = allPagos[0] ?? null;
  const fechaPago = pagoGroups[0]?.fechaPago ?? null;

  const distinctCurrencies = new Set(pagoGroups.map((g) => g.pagoMoneda));
  // Varios <Pago> en la misma moneda extranjera con TipoCambioP distinto: convertir cada uno a MXN.
  const distinctRates = new Set(
    pagoGroups.filter((g) => g.pagoMoneda !== 'MXN').map((g) => g.pagoTipoCambio)
  );
  const hasMixedCurrencies = distinctCurrencies.size > 1 || distinctRates.size > 1;
  const hasTotalesMxn = pagoTotales !== null && getAttr(pagoTotales, 'MontoTotalPagos') !== '';

  let montoTotalPagos = numAttr(pagoTotales, 'MontoTotalPagos');
  if (montoTotalPagos === 0) {
    for (const g of pagoGroups) {
      montoTotalPagos +=
        (hasTotalesMxn || hasMixedCurrencies) && g.pagoMoneda !== 'MXN'
          ? g.monto * g.pagoTipoCambio
          : g.monto;
    }
  }

  const hasExplicitBases = ['IVA16', 'IVA8', 'IVA0', 'IVAExento']
    .some(rate => getAttr(pagoTotales, 'TotalTrasladosBase' + rate) !== '');
  const baseExento = numAttr(pagoTotales, 'TotalTrasladosBaseIVAExento');

  const singleCurrency = pagoGroups[0]?.pagoMoneda ?? 'MXN';
  const moneda = hasTotalesMxn || hasMixedCurrencies || hasExplicitBases ? 'MXN' : singleCurrency;
  const tipoCambio = moneda === 'MXN' ? 1 : (pagoGroups[0]?.pagoTipoCambio ?? 1);

  let isrRetenido = numAttr(pagoTotales, 'TotalRetencionesISR');
  let ivaRetenido = numAttr(pagoTotales, 'TotalRetencionesIVA');

  const uuidsRelacionados = allDoctosRel
    .map((dr) => getAttr(dr, 'IdDocumento').toUpperCase())
    .filter(Boolean);
  const uuidRelacionado = uuidsRelacionados[0] || fallbackUuidRel;
  const { relatedDocs, exentoDrFallback, noObjetoDrFallback, drImpPagadoSum, paridadInvalida } =
    leerDocumentosDePago(reader, pagoGroups, moneda, baseExento);
  if (paridadInvalida) hasInvalidPagoTc = true;
  if (montoTotalPagos === 0) montoTotalPagos = drImpPagadoSum;

  const nodeTaxes = collectExplicitNodeTaxes(reader, pagoGroups, moneda);
  if (isrRetenido === 0) isrRetenido = nodeTaxes.isrRet;
  if (ivaRetenido === 0) ivaRetenido = nodeTaxes.ivaRet;

  let subtotal: number;
  let ivaTrasladado: number;
  let taxBreakdown: CfdiTaxBreakdown;

  const baseNoObjeto = round2(noObjetoDrFallback);
  if (hasExplicitBases || nodeTaxes.hasExplicit) {
    const taxes = hasExplicitBases ? {
      base16: numAttr(pagoTotales, 'TotalTrasladosBaseIVA16'),
      iva16: numAttr(pagoTotales, 'TotalTrasladosImpuestoIVA16'),
      base8: numAttr(pagoTotales, 'TotalTrasladosBaseIVA8'),
      iva8: numAttr(pagoTotales, 'TotalTrasladosImpuestoIVA8'),
      base0: numAttr(pagoTotales, 'TotalTrasladosBaseIVA0'),
      baseExento
    } : nodeTaxes;
    const exento = taxes.baseExento + exentoDrFallback;
    ivaTrasladado = taxes.iva16 + taxes.iva8;
    const baseSum = taxes.base16 + taxes.base8 + taxes.base0 + exento + baseNoObjeto;
    subtotal = hasExplicitBases || baseSum > 0 ? baseSum : Math.max(0, montoTotalPagos - ivaTrasladado);
    taxBreakdown = {
      base16: round2(taxes.base16),
      iva16: round2(taxes.iva16),
      base8: round2(taxes.base8),
      iva8: round2(taxes.iva8),
      base0: round2(taxes.base0),
      baseExento: round2(exento),
      ...(baseNoObjeto > 0 ? { baseNoObjeto } : {}),
      ieps: round2(nodeTaxes.ieps)
    };
  } else {
    // Sin impuestos explícitos, el remanente se clasifica como base cero sin fabricar IVA.
    subtotal = montoTotalPagos;
    ivaTrasladado = 0;
    const exento = round2(exentoDrFallback);
    const remaining = subtotal - exento - baseNoObjeto;
    const synthetic = (exento === 0 && baseNoObjeto === 0) || remaining > 0.01;
    taxBreakdown = {
      base16: 0,
      iva16: 0,
      base8: 0,
      iva8: 0,
      base0: round2(Math.max(0, remaining)),
      baseExento: exento,
      ...(baseNoObjeto > 0 ? { baseNoObjeto } : {}),
      ieps: 0,
      ...(synthetic ? { isSyntheticFallback: true } : {})
    };
  }

  return {
    fechaPago,
    subtotal: round2(subtotal),
    ivaTrasladado: round2(ivaTrasladado),
    isrRetenido: round2(isrRetenido),
    ivaRetenido: round2(ivaRetenido),
    total: round2(montoTotalPagos),
    formaPago: getAttr(firstPago, 'FormaDePagoP') || '03',
    moneda,
    tipoCambio,
    tipoCambioInvalido: hasInvalidPagoTc,
    uuidRelacionado,
    uuidsRelacionados,
    relatedDocs,
    taxBreakdown
  };
}
