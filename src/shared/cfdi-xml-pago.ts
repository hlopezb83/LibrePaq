import type { CfdiRelatedDoc, CfdiTaxBreakdown } from './types';
import { findNodes, getAttr, round2, type XmlNode } from './cfdi-xml-nodes';
import { collectExplicitNodeTaxes, hasExentoTrasladoDr } from './cfdi-xml-pago-helpers';

export function parsePago20Complement(doc: XmlNode, fallbackUuidRel: string | null) {
  const pagoTotales = findNodes(doc, 'Totales')[0] ?? null;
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
    const monto = parseFloat(getAttr(pNode, 'Monto') || '0') || 0;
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
  const rawFechaPago = getAttr(firstPago, 'FechaPago');
  const fechaPago = rawFechaPago ? rawFechaPago.slice(0, 10) : null;

  const distinctCurrencies = new Set(pagoGroups.map((g) => g.pagoMoneda));
  // Varios <Pago> en la misma moneda extranjera con TipoCambioP distinto: convertir cada uno a MXN.
  const distinctRates = new Set(
    pagoGroups.filter((g) => g.pagoMoneda !== 'MXN').map((g) => g.pagoTipoCambio)
  );
  const hasMixedCurrencies = distinctCurrencies.size > 1 || distinctRates.size > 1;
  const hasTotalesMxn = pagoTotales !== null && getAttr(pagoTotales, 'MontoTotalPagos') !== '';

  let montoTotalPagos = parseFloat(getAttr(pagoTotales, 'MontoTotalPagos') || '0') || 0;
  if (montoTotalPagos === 0) {
    for (const g of pagoGroups) {
      montoTotalPagos +=
        (hasTotalesMxn || hasMixedCurrencies) && g.pagoMoneda !== 'MXN'
          ? g.monto * g.pagoTipoCambio
          : g.monto;
    }
  }

  const rawBaseIva16 = getAttr(pagoTotales, 'TotalTrasladosBaseIVA16');
  const rawImpIva16 = getAttr(pagoTotales, 'TotalTrasladosImpuestoIVA16');
  const rawBaseIva8 = getAttr(pagoTotales, 'TotalTrasladosBaseIVA8');
  const rawImpIva8 = getAttr(pagoTotales, 'TotalTrasladosImpuestoIVA8');
  const rawBaseIva0 = getAttr(pagoTotales, 'TotalTrasladosBaseIVA0');
  const rawBaseExento = getAttr(pagoTotales, 'TotalTrasladosBaseIVAExento');
  const hasExplicitBases =
    rawBaseIva16 !== '' || rawBaseIva8 !== '' || rawBaseIva0 !== '' || rawBaseExento !== '';

  const base16 = parseFloat(rawBaseIva16 || '0') || 0;
  const imp16 = parseFloat(rawImpIva16 || '0') || 0;
  const base8 = parseFloat(rawBaseIva8 || '0') || 0;
  const imp8 = parseFloat(rawImpIva8 || '0') || 0;
  const base0 = parseFloat(rawBaseIva0 || '0') || 0;
  const baseExento = parseFloat(rawBaseExento || '0') || 0;

  const singleCurrency = pagoGroups[0]?.pagoMoneda ?? 'MXN';
  const moneda = hasTotalesMxn || hasMixedCurrencies || hasExplicitBases ? 'MXN' : singleCurrency;
  const tipoCambio = moneda === 'MXN' ? 1 : (pagoGroups[0]?.pagoTipoCambio ?? 1);

  let isrRetenido = parseFloat(getAttr(pagoTotales, 'TotalRetencionesISR') || '0') || 0;
  let ivaRetenido = parseFloat(getAttr(pagoTotales, 'TotalRetencionesIVA') || '0') || 0;

  const uuidsRelacionados = allDoctosRel
    .map((dr) => getAttr(dr, 'IdDocumento').toUpperCase())
    .filter(Boolean);
  const uuidRelacionado = uuidsRelacionados[0] || fallbackUuidRel;

  const relatedDocs: CfdiRelatedDoc[] = [];
  let exentoDrFallback = 0;
  let noObjetoDrFallback = 0;
  let drImpPagadoSum = 0;
  for (const g of pagoGroups) {
    for (const dr of g.drNodes) {
      const idDocumento = getAttr(dr, 'IdDocumento').toUpperCase();
      if (!idDocumento) continue;
      const numParcialidad = Number.parseInt(getAttr(dr, 'NumParcialidad') || '1', 10) || 1;
      const impSaldoAnt = round2(parseFloat(getAttr(dr, 'ImpSaldoAnt') || '0') || 0);
      const impPagado = round2(parseFloat(getAttr(dr, 'ImpPagado') || '0') || 0);
      const impSaldoInsoluto = round2(parseFloat(getAttr(dr, 'ImpSaldoInsoluto') || '0') || 0);
      const saldoInsolutoInconsistente =
        Math.abs((impSaldoAnt - impPagado) - impSaldoInsoluto) > 0.01;
      const monedaDr = getAttr(dr, 'MonedaDR').toUpperCase() || undefined;
      const rawEq = getAttr(dr, 'EquivalenciaDR') || getAttr(dr, 'TipoCambioDR');
      const parsedEq = rawEq ? parseFloat(rawEq) : NaN;
      const equivalenciaDr = Number.isFinite(parsedEq) && parsedEq > 0 ? parsedEq : undefined;
      const isInvalidMxnEq = Boolean(
        monedaDr === 'MXN' &&
          g.pagoMoneda !== 'MXN' &&
          (equivalenciaDr === undefined || Math.abs(equivalenciaDr - 1) < 1e-6)
      );
      const equivalenciaDrInvalida = Boolean(
        (monedaDr && monedaDr !== 'XXX' && monedaDr !== g.pagoMoneda && equivalenciaDr === undefined) ||
          isInvalidMxnEq
      );
      if (equivalenciaDrInvalida) hasInvalidPagoTc = true;
      const hasValidDrEq =
        equivalenciaDr !== undefined &&
        !(monedaDr === 'MXN' && g.pagoMoneda !== 'MXN' && Math.abs(equivalenciaDr - 1) < 1e-6);
      const impInHeaderCur =
        moneda === 'MXN'
          ? monedaDr === 'MXN'
            ? g.pagoMoneda !== 'MXN' && hasValidDrEq
              ? (impPagado / equivalenciaDr!) * g.pagoTipoCambio
              : impPagado
            : (monedaDr || g.pagoMoneda) !== 'MXN'
              ? monedaDr === g.pagoMoneda || !monedaDr
                ? impPagado * g.pagoTipoCambio
                : hasValidDrEq
                  ? (impPagado / equivalenciaDr!) * g.pagoTipoCambio
                  : impPagado * g.pagoTipoCambio
              : impPagado
          : monedaDr && monedaDr !== g.pagoMoneda && hasValidDrEq
            ? impPagado / equivalenciaDr!
            : impPagado;
      drImpPagadoSum += impInHeaderCur;
      const objetoImpDr = getAttr(dr, 'ObjetoImpDR');
      if (objetoImpDr === '01') {
        noObjetoDrFallback += impInHeaderCur;
      } else if ((objetoImpDr === '03' || objetoImpDr === '04') && baseExento <= 0 && !hasExentoTrasladoDr(dr)) {
        exentoDrFallback += impInHeaderCur;
      }
      relatedDocs.push({
        idDocumento,
        numParcialidad,
        impSaldoAnt,
        impPagado,
        impSaldoInsoluto,
        ...(g.fechaPago ? { fechaPago: g.fechaPago } : {}),
        ...(monedaDr ? { monedaDr } : {}),
        ...(equivalenciaDr !== undefined ? { equivalenciaDr } : {}),
        ...(equivalenciaDrInvalida ? { equivalenciaDrInvalida: true } : {}),
        ...(saldoInsolutoInconsistente ? { saldoInsolutoInconsistente: true } : {}),
        ...(g.pagoMoneda !== 'MXN'
          ? { pagoMoneda: g.pagoMoneda, pagoTipoCambio: g.pagoTipoCambio }
          : {})
      } as CfdiRelatedDoc);
    }
  }
  if (montoTotalPagos === 0) montoTotalPagos = drImpPagadoSum;

  const nodeTaxes = collectExplicitNodeTaxes(pagoGroups, moneda);
  if (isrRetenido === 0) isrRetenido = nodeTaxes.isrRet;
  if (ivaRetenido === 0) ivaRetenido = nodeTaxes.ivaRet;

  let subtotal: number;
  let ivaTrasladado: number;
  let taxBreakdown: CfdiTaxBreakdown;

  if (hasExplicitBases) {
    const effectiveBaseExento = baseExento + exentoDrFallback;
    const baseNoObjeto = round2(noObjetoDrFallback);
    subtotal = base16 + base8 + base0 + effectiveBaseExento + baseNoObjeto;
    ivaTrasladado = imp16 + imp8;
    taxBreakdown = {
      base16: round2(base16),
      iva16: round2(imp16),
      base8: round2(base8),
      iva8: round2(imp8),
      base0: round2(base0),
      baseExento: round2(effectiveBaseExento),
      ...(baseNoObjeto > 0 ? { baseNoObjeto } : {}),
      ieps: round2(nodeTaxes.ieps)
    } as CfdiTaxBreakdown;
  } else if (nodeTaxes.hasExplicit) {
    const effectiveExento = nodeTaxes.baseExento + exentoDrFallback;
    const baseNoObjeto = round2(noObjetoDrFallback);
    ivaTrasladado = nodeTaxes.iva16 + nodeTaxes.iva8;
    const baseSum = nodeTaxes.base16 + nodeTaxes.base8 + nodeTaxes.base0 + effectiveExento + baseNoObjeto;
    subtotal = baseSum > 0 ? baseSum : Math.max(0, montoTotalPagos - ivaTrasladado);
    taxBreakdown = {
      base16: round2(nodeTaxes.base16),
      iva16: round2(nodeTaxes.iva16),
      base8: round2(nodeTaxes.base8),
      iva8: round2(nodeTaxes.iva8),
      base0: round2(nodeTaxes.base0),
      baseExento: round2(effectiveExento),
      ...(baseNoObjeto > 0 ? { baseNoObjeto } : {}),
      ieps: round2(nodeTaxes.ieps)
    } as CfdiTaxBreakdown;
  } else {
    // Pago 1.0 o Pago sin Totales ni impuestos explícitos: NO fabricar IVA 16%
    subtotal = montoTotalPagos;
    ivaTrasladado = 0;
    const baseEx = round2(exentoDrFallback);
    const baseNoObj = round2(noObjetoDrFallback);
    const remainingBase0 = round2(Math.max(0, subtotal - baseEx - baseNoObj));
    const isSyntheticFallback =
      (baseEx === 0 && baseNoObj === 0) || subtotal - baseEx - baseNoObj > 0.01;
    taxBreakdown = {
      base16: 0,
      iva16: 0,
      base8: 0,
      iva8: 0,
      base0: remainingBase0,
      baseExento: baseEx,
      ...(baseNoObj > 0 ? { baseNoObjeto: baseNoObj } : {}),
      ieps: 0,
      // P0-10: la base0 es fabricada solo si falta clasificación explícita o queda remanente no clasificado.
      ...(isSyntheticFallback ? { isSyntheticFallback: true } : {})
    } as CfdiTaxBreakdown;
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
