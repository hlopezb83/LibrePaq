import {
  type CfdiRelatedDoc,
  type CfdiTaxBreakdown,
  type XmlElementNode,
  attr,
  findAll,
  findFirst,
  numAttr,
  round2
} from './cfdi-xml-tree.ts';

export function parsePago20(comprobante: XmlElementNode, fallbackUuidRel: string | null) {
  const pagoTotales = findFirst(comprobante, 'Totales');
  const allPagos = findAll(comprobante, 'Pago');
  const allDoctosRel = findAll(comprobante, 'DoctoRelacionado');

  let hasInvalidPagoTc = false;
  const pagoGroups = (allPagos.length > 0 ? allPagos : [null]).map((pNode, idx) => {
    const rawMonedaP = attr(pNode, 'MonedaP').toUpperCase();
    const pagoMoneda = rawMonedaP && rawMonedaP !== 'XXX' ? rawMonedaP : 'MXN';
    const parsedTcP = parseFloat(attr(pNode, 'TipoCambioP'));
    if (pNode && rawMonedaP && rawMonedaP !== 'MXN' && rawMonedaP !== 'XXX' && (!Number.isFinite(parsedTcP) || parsedTcP <= 0)) {
      hasInvalidPagoTc = true;
    }
    const pagoTipoCambio =
      pagoMoneda === 'MXN' ? 1 : Number.isFinite(parsedTcP) && parsedTcP > 0 ? parsedTcP : 1;
    const monto = numAttr(pNode, 'Monto');
    const rawGroupFechaPago = attr(pNode, 'FechaPago');
    const groupFechaPago = rawGroupFechaPago ? rawGroupFechaPago.slice(0, 10) : null;
    const drNodes = pNode ? findAll(pNode, 'DoctoRelacionado') : allDoctosRel;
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
  const rawFechaPago = attr(firstPago, 'FechaPago');
  const fechaPago = rawFechaPago ? rawFechaPago.slice(0, 10) : null;
  const distinctCurrencies = new Set(pagoGroups.map((g) => g.pagoMoneda));
  const distinctRates = new Set(
    pagoGroups.filter((g) => g.pagoMoneda !== 'MXN').map((g) => g.pagoTipoCambio)
  );
  const hasMixedCurrencies = distinctCurrencies.size > 1 || distinctRates.size > 1;
  const hasTotalesMxn = pagoTotales !== null && attr(pagoTotales, 'MontoTotalPagos') !== '';

  let montoTotalPagos = numAttr(pagoTotales, 'MontoTotalPagos');
  if (montoTotalPagos === 0) {
    for (const g of pagoGroups) {
      montoTotalPagos +=
        (hasTotalesMxn || hasMixedCurrencies) && g.pagoMoneda !== 'MXN'
          ? g.monto * g.pagoTipoCambio
          : g.monto;
    }
  }

  const rawBase16 = attr(pagoTotales, 'TotalTrasladosBaseIVA16');
  const rawBase8 = attr(pagoTotales, 'TotalTrasladosBaseIVA8');
  const rawBase0 = attr(pagoTotales, 'TotalTrasladosBaseIVA0');
  const rawBaseExento = attr(pagoTotales, 'TotalTrasladosBaseIVAExento');
  const hasExplicitBases =
    rawBase16 !== '' || rawBase8 !== '' || rawBase0 !== '' || rawBaseExento !== '';

  const base16 = numAttr(pagoTotales, 'TotalTrasladosBaseIVA16');
  const imp16 = numAttr(pagoTotales, 'TotalTrasladosImpuestoIVA16');
  const base8 = numAttr(pagoTotales, 'TotalTrasladosBaseIVA8');
  const imp8 = numAttr(pagoTotales, 'TotalTrasladosImpuestoIVA8');
  const base0 = numAttr(pagoTotales, 'TotalTrasladosBaseIVA0');
  const baseExento = numAttr(pagoTotales, 'TotalTrasladosBaseIVAExento');

  const singleCurrency = pagoGroups[0]?.pagoMoneda ?? 'MXN';
  const moneda = hasTotalesMxn || hasMixedCurrencies || hasExplicitBases ? 'MXN' : singleCurrency;
  const tipoCambio = moneda === 'MXN' ? 1 : (pagoGroups[0]?.pagoTipoCambio ?? 1);
  let isrRetenido = numAttr(pagoTotales, 'TotalRetencionesISR');
  let ivaRetenido = numAttr(pagoTotales, 'TotalRetencionesIVA');

  const uuidsRel = allDoctosRel.map((dr) => attr(dr, 'IdDocumento').toUpperCase()).filter(Boolean);
  const uuidRelacionado = uuidsRel[0] || fallbackUuidRel;

  const relatedDocs: CfdiRelatedDoc[] = [];
  let exentoDrFallback = 0;
  let noObjetoDrFallback = 0;
  let drImpPagadoSum = 0;

  for (const g of pagoGroups) {
    for (const dr of g.drNodes) {
      const idDocumento = attr(dr, 'IdDocumento').toUpperCase();
      if (!idDocumento) continue;
      const numParcialidad = Number.parseInt(attr(dr, 'NumParcialidad') || '1', 10) || 1;
      const impSaldoAnt = round2(numAttr(dr, 'ImpSaldoAnt'));
      const impPagado = round2(numAttr(dr, 'ImpPagado'));
      const impSaldoInsoluto = round2(numAttr(dr, 'ImpSaldoInsoluto'));
      const saldoInsolutoInconsistente =
        Math.abs((impSaldoAnt - impPagado) - impSaldoInsoluto) > 0.01;
      const monedaDr = attr(dr, 'MonedaDR').toUpperCase() || undefined;
      const rawEq = attr(dr, 'EquivalenciaDR') || attr(dr, 'TipoCambioDR');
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
      const objetoImpDr = attr(dr, 'ObjetoImpDR');
      if (objetoImpDr === '01') {
        noObjetoDrFallback += impInHeaderCur;
      } else if ((objetoImpDr === '03' || objetoImpDr === '04') && baseExento <= 0) {
        const hasExentoDr = findAll(dr, 'TrasladoDR').some(
          (t) => (attr(t, 'TipoFactorDR') || attr(t, 'TipoFactor')) === 'Exento'
        );
        if (!hasExentoDr) exentoDrFallback += impInHeaderCur;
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

  let expHasExplicit = false;
  let expB16 = 0;
  let expI16 = 0;
  let expB8 = 0;
  let expI8 = 0;
  let expB0 = 0;
  let expBEx = 0;
  let expIeps = 0;
  let nodeIsrRet = 0;
  let nodeIvaRet = 0;
  for (const g of pagoGroups) {
    if (!g.pNode) continue;
    const mult = moneda === 'MXN' && g.pagoMoneda !== 'MXN' ? g.pagoTipoCambio : 1;
    const accumTraslados = (nodes: XmlElementNode[], factorMult: number) => {
      for (const t of nodes) {
        expHasExplicit = true;
        const imp = attr(t, 'ImpuestoP') || attr(t, 'ImpuestoDR') || attr(t, 'Impuesto');
        const factor = attr(t, 'TipoFactorP') || attr(t, 'TipoFactorDR') || attr(t, 'TipoFactor');
        const tasa = numAttr(t, 'TasaOCuotaP') || numAttr(t, 'TasaOCuotaDR') || numAttr(t, 'TasaOCuota');
        const base = (numAttr(t, 'BaseP') || numAttr(t, 'BaseDR') || numAttr(t, 'Base')) * factorMult;
        const importe = (numAttr(t, 'ImporteP') || numAttr(t, 'ImporteDR') || numAttr(t, 'Importe')) * factorMult;
        if (imp === '003') {
          if (importe > 0) expIeps += importe;
          continue;
        }
        if (imp !== '002' && imp !== '') continue;
        if (factor === 'Exento') expBEx += base;
        else if (Math.abs(tasa - 0.16) < 0.005) { expI16 += importe; expB16 += base > 0 ? base : importe / 0.16; }
        else if (Math.abs(tasa - 0.08) < 0.005) { expI8 += importe; expB8 += base > 0 ? base : importe / 0.08; }
        else if (factor === 'Tasa' && tasa === 0) expB0 += base;
        else if (importe > 0) { expI16 += importe; expB16 += base > 0 ? base : importe / 0.16; }
      }
    };
    const accumRetenciones = (nodes: XmlElementNode[], factorMult: number) => {
      for (const r of nodes) {
        const imp = attr(r, 'ImpuestoP') || attr(r, 'ImpuestoDR') || attr(r, 'Impuesto');
        const importe = (numAttr(r, 'ImporteP') || numAttr(r, 'ImporteDR') || numAttr(r, 'Importe')) * factorMult;
        if (imp === '001') nodeIsrRet += importe;
        else if (imp === '002') nodeIvaRet += importe;
      }
    };
    const resolveDrMult = (dr: XmlElementNode): number => {
      const monedaDr = (attr(dr, 'MonedaDR') || g.pagoMoneda).toUpperCase();
      const rawEq = attr(dr, 'EquivalenciaDR') || attr(dr, 'TipoCambioDR');
      const eqDr = rawEq ? parseFloat(rawEq) : NaN;
      const isInvalidMxnEq =
        monedaDr === 'MXN' &&
        moneda === 'MXN' &&
        g.pagoMoneda !== 'MXN' &&
        (!Number.isFinite(eqDr) || eqDr <= 0 || Math.abs(eqDr - 1) < 1e-6);
      if (isInvalidMxnEq) return 1;
      const drToPago = Number.isFinite(eqDr) && eqDr > 0 && g.pagoMoneda !== monedaDr ? 1 / eqDr : 1;
      return drToPago * mult;
    };
    const pTras = [...findAll(g.pNode, 'TrasladoP'), ...findAll(g.pNode, 'Traslado')];
    if (pTras.length > 0) accumTraslados(pTras, mult);
    else if (g.drNodes.length > 0) {
      for (const dr of g.drNodes) accumTraslados(findAll(dr, 'TrasladoDR'), resolveDrMult(dr));
    } else accumTraslados(findAll(g.pNode, 'TrasladoDR'), mult);
    const pRet = [...findAll(g.pNode, 'RetencionP'), ...findAll(g.pNode, 'Retencion')];
    if (pRet.length > 0) accumRetenciones(pRet, mult);
    else if (g.drNodes.length > 0) {
      for (const dr of g.drNodes) accumRetenciones(findAll(dr, 'RetencionDR'), resolveDrMult(dr));
    } else accumRetenciones(findAll(g.pNode, 'RetencionDR'), mult);
  }
  if (isrRetenido === 0) isrRetenido = nodeIsrRet;
  if (ivaRetenido === 0) ivaRetenido = nodeIvaRet;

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
      ieps: round2(expIeps)
    };
  } else if (expHasExplicit) {
    const effectiveEx = expBEx + exentoDrFallback;
    const baseNoObjeto = round2(noObjetoDrFallback);
    ivaTrasladado = expI16 + expI8;
    const baseSum = expB16 + expB8 + expB0 + effectiveEx + baseNoObjeto;
    subtotal = baseSum > 0 ? baseSum : Math.max(0, montoTotalPagos - ivaTrasladado);
    taxBreakdown = {
      base16: round2(expB16),
      iva16: round2(expI16),
      base8: round2(expB8),
      iva8: round2(expI8),
      base0: round2(expB0),
      baseExento: round2(effectiveEx),
      ...(baseNoObjeto > 0 ? { baseNoObjeto } : {}),
      ieps: round2(expIeps)
    };
  } else {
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
      ...(isSyntheticFallback ? { isSyntheticFallback: true } : {})
    };
  }

  return {
    fechaPago,
    subtotal: round2(subtotal),
    ivaTrasladado: round2(ivaTrasladado),
    isrRetenido: round2(isrRetenido),
    ivaRetenido: round2(ivaRetenido),
    total: round2(montoTotalPagos),
    formaPago: attr(firstPago, 'FormaDePagoP') || '03',
    moneda,
    tipoCambio,
    tipoCambioInvalido: hasInvalidPagoTc,
    uuidRelacionado,
    uuidsRelacionados: uuidsRel,
    taxBreakdown,
    relatedDocs
  };
}
