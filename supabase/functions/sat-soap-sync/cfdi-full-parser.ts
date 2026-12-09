export interface CfdiTaxBreakdown {
  base16: number;
  iva16: number;
  base8: number;
  iva8: number;
  base0: number;
  baseExento: number;
  baseNoObjeto?: number;
  ieps: number;
  objetoImp?: string;
  isSyntheticFallback?: boolean;
  localRetenido?: number;
  localTrasladado?: number;
}

export interface CfdiRelatedDoc {
  idDocumento: string;
  numParcialidad: number;
  impSaldoAnt: number;
  impPagado: number;
  impSaldoInsoluto: number;
  fechaPago?: string;
  monedaDr?: string;
  equivalenciaDr?: number;
  equivalenciaDrInvalida?: boolean;
  saldoInsolutoInconsistente?: boolean;
  pagoMoneda?: string;
  pagoTipoCambio?: number;
}

export interface ParsedCfdiFull {
  uuid: string;
  fecha: string;
  fechaPago?: string | null;
  tipoComprobante: string;
  serie: string;
  folio: string;
  emisorRfc: string;
  emisorNombre: string;
  receptorRfc: string;
  receptorNombre: string;
  conceptoPrincipal: string;
  claveProdServ: string;
  moneda: string;
  tipoCambio: number;
  tipoCambioInvalido?: boolean;
  subtotal: number;
  descuento: number;
  ivaTrasladado: number;
  isrRetenido: number;
  ivaRetenido: number;
  total: number;
  metodoPago: string;
  formaPago: string;
  usoCfdi: string;
  uuidRelacionado: string | null;
  uuidsRelacionados?: string[];
  otrosPagosNomina?: number;
  taxBreakdown: CfdiTaxBreakdown | null;
  relatedDocs: CfdiRelatedDoc[] | null;
  exportacion?: '01' | '02' | '03' | '04';
  informacionGlobal?: { periodicidad: string; meses: string; anio: string } | null;
  cartaPorte?: {
    version: string;
    idCcp: string;
    idCcpValid: boolean;
    transpInternac: string;
    totalDistRec?: number;
  } | null;
}

interface XmlElementNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlElementNode[];
}

const round2 = (n: number): number => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

export function decodeXmlEntities(value: string): string {
  if (!value || !value.includes('&')) return value;
  return value
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m;
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z_][\wñÑ:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(attrText)) !== null) {
    const rawName = m[1] || '';
    const localName = rawName.includes(':') ? rawName.split(':').pop()! : rawName;
    attrs[localName.toLowerCase()] = decodeXmlEntities((m[2] ?? m[3] ?? '').trim());
  }
  return attrs;
}

const MAX_XML_TAGS = 2500;

function parseXmlTree(xmlRaw: string): XmlElementNode {
  const cleaned = xmlRaw
    .replace(/<(?:[A-Za-z_][\w.-]*:)?Addenda\b[^>]*>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?Addenda\s*>/gi, '')
    .replace(/<(?:[A-Za-z_][\w.-]*:)?Addenda\b[^>]*\/\s*>/gi, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '');
  const root: XmlElementNode = { name: '__root__', attrs: {}, children: [] };
  const stack: XmlElementNode[] = [root];
  const tagRegex = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+(?:"[^"]*"|'[^']*'|[^<>"'/])*)?)(\/?)>/g;
  let m: RegExpExecArray | null;
  let tagCount = 0;

  while ((m = tagRegex.exec(cleaned)) !== null) {
    const isClosing = m[1] === '/';
    const rawName = m[2] || '';
    const localName = rawName.includes(':') ? rawName.split(':').pop()! : rawName;
    const attrText = m[3] || '';
    const isSelfClosing = m[4] === '/';

    if (isClosing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.name.toLowerCase() === localName.toLowerCase()) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    tagCount += 1;
    if (tagCount > MAX_XML_TAGS) {
      throw new Error(
        `CFDI_XML_MAX_TAGS_EXCEEDED: El archivo XML excede el límite de seguridad de ${MAX_XML_TAGS} nodos.`
      );
    }

    const node: XmlElementNode = {
      name: localName,
      attrs: attrText ? parseAttributes(attrText) : {},
      children: []
    };
    stack[stack.length - 1]!.children.push(node);
    if (!isSelfClosing) {
      stack.push(node);
    }
  }
  return root;
}

function findFirst(node: XmlElementNode | null, targetName: string): XmlElementNode | null {
  if (!node) return null;
  const target = targetName.toLowerCase();
  for (const child of node.children) {
    if (child.name.toLowerCase() === target) return child;
  }
  for (const child of node.children) {
    const found = findFirst(child, targetName);
    if (found) return found;
  }
  return null;
}

function findAll(node: XmlElementNode | null, targetName: string, out: XmlElementNode[] = []): XmlElementNode[] {
  if (!node) return out;
  const target = targetName.toLowerCase();
  for (const child of node.children) {
    if (child.name.toLowerCase() === target) out.push(child);
    findAll(child, targetName, out);
  }
  return out;
}

function findDirectChildren(node: XmlElementNode | null, targetName: string): XmlElementNode[] {
  if (!node) return [];
  const target = targetName.toLowerCase();
  return node.children.filter((c) => c.name.toLowerCase() === target);
}

const attr = (node: XmlElementNode | null, key: string): string =>
  node?.attrs[key.toLowerCase()] ?? '';

const numAttr = (node: XmlElementNode | null, key: string): number => {
  const val = parseFloat(attr(node, key));
  return Number.isFinite(val) ? val : 0;
};

function parsePago20(comprobante: XmlElementNode, fallbackUuidRel: string | null) {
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
    // TrasladoDR/RetencionDR vienen en la moneda del documento relacionado: 1/EquivalenciaDR → moneda del pago.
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

function parseNomina12(comprobante: XmlElementNode, baseSubtotal: number, baseDescuento: number) {
  const nominas = findAll(comprobante, 'Nomina');
  const firstFechaPago = nominas.map((n) => attr(n, 'FechaPago')).find((f) => f !== '') ?? '';
  const fechaPago = firstFechaPago ? firstFechaPago.slice(0, 10) : null;
  let rawTotalPercep = '';
  let sumPercep = 0;
  let totalOtrosPagos = 0;
  let totalImpuestosRet = 0;
  let totalOtrasDed = 0;
  let totalDeducciones = 0;
  // Recibos con varios <Nomina> (ordinaria + extraordinaria): se suman todos los nodos.
  for (const nomina of nominas) {
    const deducciones = findFirst(nomina, 'Deducciones');
    const rawNodePercep = attr(nomina, 'TotalPercepciones');
    if (rawNodePercep !== '') {
      rawTotalPercep = rawNodePercep;
      sumPercep += parseFloat(rawNodePercep) || 0;
    }
    totalOtrosPagos += numAttr(nomina, 'TotalOtrosPagos');
    totalImpuestosRet += numAttr(deducciones, 'TotalImpuestosRetenidos');
    totalOtrasDed += numAttr(deducciones, 'TotalOtrasDeducciones');
    totalDeducciones += numAttr(nomina, 'TotalDeducciones');
  }
  const totalPercep = rawTotalPercep !== '' ? sumPercep : baseSubtotal;

  const subtotal =
    rawTotalPercep !== '' ? round2(totalPercep + totalOtrosPagos) : round2(baseSubtotal);
  const isrRetenido = round2(totalImpuestosRet);
  const descuento =
    totalOtrasDed > 0
      ? round2(totalOtrasDed)
      : totalDeducciones > 0
        ? round2(Math.max(0, totalDeducciones - isrRetenido))
        : round2(baseDescuento);
  const total = round2(subtotal - isrRetenido - descuento);

  return {
    fechaPago,
    subtotal,
    isrRetenido,
    descuento,
    total,
    otrosPagosNomina: round2(totalOtrosPagos)
  };
}

function parseStandardImpuestosAndBreakdown(comprobante: XmlElementNode, netSubtotal: number) {
  const rootImpuestosList = findDirectChildren(comprobante, 'Impuestos');
  const globalImp = rootImpuestosList[rootImpuestosList.length - 1] ?? null;
  const conceptosNode = findFirst(comprobante, 'Conceptos');
  const conceptos = findDirectChildren(conceptosNode, 'Concepto');

  const rootTraslados = globalImp ? findAll(globalImp, 'Traslado') : [];
  const conceptTraslados =
    rootTraslados.length > 0
      ? []
      : conceptos.flatMap((c) => findAll(findFirst(c, 'Impuestos'), 'Traslado'));
  const traslados = rootTraslados.length > 0 ? rootTraslados : conceptTraslados;

  let ivaTrasladado = 0;
  let base16 = 0;
  let iva16 = 0;
  let base8 = 0;
  let iva8 = 0;
  let base0 = 0;
  let baseExento = 0;
  let baseNoObjeto = 0;
  let ieps = 0;

  for (const t of traslados) {
    const imp = attr(t, 'Impuesto');
    const factor = attr(t, 'TipoFactor');
    const tasa = numAttr(t, 'TasaOCuota');
    const base = numAttr(t, 'Base');
    const importe = numAttr(t, 'Importe');

    if (imp === '003') {
      ieps += importe;
    } else if (imp === '002' || !imp) {
      if (factor === 'Exento') {
        baseExento += base;
      } else if (Math.abs(tasa - 0.16) < 0.005) {
        ivaTrasladado += importe;
        iva16 += importe;
        base16 += base > 0 ? base : importe / 0.16;
      } else if (Math.abs(tasa - 0.08) < 0.005) {
        ivaTrasladado += importe;
        iva8 += importe;
        base8 += base > 0 ? base : importe / 0.08;
      } else if (factor === 'Tasa' && tasa === 0) {
        base0 += base;
      } else if (importe > 0) {
        ivaTrasladado += importe;
        iva16 += importe;
        base16 += base > 0 ? base : importe / 0.16;
      }
    }
  }

  if (traslados.length === 0 && globalImp) {
    ivaTrasladado = numAttr(globalImp, 'TotalImpuestosTrasladados');
  }

  const hasRootExento = rootTraslados.some(
    (t) => (attr(t, 'Impuesto') === '002' || !attr(t, 'Impuesto')) && attr(t, 'TipoFactor') === 'Exento'
  );
  const hasRootBase0 = base0 > 0;
  let firstObjetoImp: string | undefined;
  for (const c of conceptos) {
    const obj = attr(c, 'ObjetoImp');
    if (!firstObjetoImp && obj) firstObjetoImp = obj;
    const cTraslados = findAll(c, 'Traslado');
    const netImp = Math.max(0, numAttr(c, 'Importe') - numAttr(c, 'Descuento'));
    if (obj === '01' && cTraslados.length === 0) {
      baseNoObjeto += netImp;
    } else if ((obj === '03' || obj === '04') && cTraslados.length === 0) {
      baseExento += netImp;
    } else if (cTraslados.length > 0 && cTraslados.every((ct) => attr(ct, 'Impuesto') === '003')) {
      // Concepto solo con IEPS (sin traslado de IVA): usar importe neto (ct@Base puede ser unidades físicas en Cuota).
      baseExento += netImp;
    } else if (rootTraslados.length > 0 && cTraslados.length > 0) {
      for (const ct of cTraslados) {
        const ctImp = attr(ct, 'Impuesto');
        if (ctImp !== '002' && ctImp !== '') continue;
        const ctFactor = attr(ct, 'TipoFactor');
        const ctTasa = numAttr(ct, 'TasaOCuota');
        const ctBase = numAttr(ct, 'Base');
        if (!hasRootExento && ctFactor === 'Exento') {
          baseExento += ctBase || netImp;
        } else if (!hasRootBase0 && ctFactor === 'Tasa' && ctTasa === 0) {
          // CFDI mixto 16%+0%: conservar base0 por concepto cuando el resumen raíz no la trae.
          base0 += ctBase || netImp;
        }
      }
    }
  }

  if (base16 === 0 && iva16 === 0 && base8 === 0 && iva8 === 0 && base0 === 0 && baseExento === 0 && baseNoObjeto === 0) {
    const netSub = Math.max(0, netSubtotal);
    if (ivaTrasladado > 0) {
      const ratio = netSub > 0 ? ivaTrasladado / netSub : 0.16;
      if (Math.abs(ratio - 0.08) < 0.015) {
        base8 = netSub;
        iva8 = ivaTrasladado;
      } else {
        base16 = netSub;
        iva16 = ivaTrasladado;
      }
    } else if (netSub > 0) {
      const onlyIeps = traslados.length > 0 && traslados.every((t) => attr(t, 'Impuesto') === '003');
      if (firstObjetoImp === '01') baseNoObjeto = netSub;
      else if (onlyIeps || firstObjetoImp === '03' || firstObjetoImp === '04') baseExento = netSub;
      else base0 = netSub;
    }
  }

  const localRetenido = findAll(comprobante, 'RetencionesLocales').reduce(
    (sum, n) => sum + numAttr(n, 'Importe'),
    0
  );
  const localTrasladado = findAll(comprobante, 'TrasladosLocales').reduce(
    (sum, n) => sum + numAttr(n, 'Importe'),
    0
  );

  const rootRetenciones = globalImp ? findAll(globalImp, 'Retencion') : [];
  const retenciones =
    rootRetenciones.length > 0
      ? rootRetenciones
      : conceptos.flatMap((c) => findAll(findFirst(c, 'Impuestos'), 'Retencion'));

  let isrRetenido = 0;
  let ivaRetenido = 0;
  for (const r of retenciones) {
    const imp = attr(r, 'Impuesto');
    const importe = numAttr(r, 'Importe');
    if (imp === '001') isrRetenido += importe;
    else if (imp === '002') ivaRetenido += importe;
  }
  const totalRetenidos = numAttr(globalImp, 'TotalImpuestosRetenidos');
  if (isrRetenido === 0 && ivaRetenido === 0 && totalRetenidos > 0) {
    isrRetenido = totalRetenidos;
  }

  const taxBreakdown: CfdiTaxBreakdown = {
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
  };

  return {
    ivaTrasladado: round2(ivaTrasladado),
    isrRetenido: round2(isrRetenido),
    ivaRetenido: round2(ivaRetenido),
    taxBreakdown
  };
}

const MAX_XML_BYTES = 5 * 1024 * 1024;
const MAX_XML_CONCEPTOS = 1000;

/** Parser CFDI 4.0/3.3 completo (Deno-compatible) con entidades XML, multi-tasa, Pagos 2.0 y Nómina 1.2. */
export function parseCfdiFull(xmlRaw: string): ParsedCfdiFull | null {
  if (typeof xmlRaw !== 'string' || xmlRaw.trim().length === 0) return null;
  if (xmlRaw.length > MAX_XML_BYTES) return null;
  const tree = parseXmlTree(xmlRaw);
  const comprobante = findFirst(tree, 'Comprobante');
  if (!comprobante) return null;

  const timbre = findFirst(comprobante, 'TimbreFiscalDigital');
  const uuid = attr(timbre, 'UUID').toUpperCase();
  if (!uuid) return null;

  const emisor = findFirst(comprobante, 'Emisor');
  const receptor = findFirst(comprobante, 'Receptor');
  const conceptos = findAll(findFirst(comprobante, 'Conceptos'), 'Concepto');
  if (conceptos.length > MAX_XML_CONCEPTOS) return null;
  const firstConcepto = conceptos[0] ?? null;

  const tipoComprobante = (attr(comprobante, 'TipoDeComprobante') || 'I').toUpperCase();
  const rawFecha = attr(comprobante, 'Fecha');
  const fecha = rawFecha ? rawFecha.slice(0, 10) : new Date().toISOString().slice(0, 10);
  let fechaPago: string | null = null;

  let subtotal = numAttr(comprobante, 'SubTotal');
  let descuento = numAttr(comprobante, 'Descuento');
  let total = numAttr(comprobante, 'Total');
  if (tipoComprobante !== 'P' && Math.round(descuento * 100) > Math.round(subtotal * 100)) {
    throw new Error(`INVALID_CFDI_DISCOUNT: El Descuento (${descuento}) no puede exceder el SubTotal (${subtotal}).`);
  }
  let ivaTrasladado = 0;
  let isrRetenido = 0;
  let ivaRetenido = 0;
  let otrosPagosNomina: number | undefined;
  let rawMetodo = (attr(comprobante, 'MetodoPago') || 'PUE').toUpperCase();
  let formaPago = attr(comprobante, 'FormaPago') || '03';
  const rawMoneda = attr(comprobante, 'Moneda').toUpperCase();
  let moneda = rawMoneda && rawMoneda !== 'XXX' ? rawMoneda : 'MXN';
  const parsedTcHeader = parseFloat(attr(comprobante, 'TipoCambio'));
  let tipoCambioInvalido =
    Boolean(rawMoneda) &&
    rawMoneda !== 'MXN' &&
    rawMoneda !== 'XXX' &&
    (!Number.isFinite(parsedTcHeader) || parsedTcHeader <= 0);
  let tipoCambio =
    moneda === 'MXN' ? 1 : Number.isFinite(parsedTcHeader) && parsedTcHeader > 0 ? parsedTcHeader : 1;

  const relEntries: Array<{ tipoRelacion: string; uuid: string }> = [];
  const relGroups = findAll(comprobante, 'CfdiRelacionados');
  if (relGroups.length > 0) {
    for (const g of relGroups) {
      const tipoRel = attr(g, 'TipoRelacion').trim();
      for (const n of findAll(g, 'CfdiRelacionado')) {
        const u = attr(n, 'UUID').toUpperCase();
        if (u) relEntries.push({ tipoRelacion: tipoRel, uuid: u });
      }
    }
  } else {
    for (const n of findAll(comprobante, 'CfdiRelacionado')) {
      const u = attr(n, 'UUID').toUpperCase();
      if (u) relEntries.push({ tipoRelacion: '', uuid: u });
    }
  }
  // Tipo E: 01/02/03 (nota de crédito, devolución, descuento) > otros > 04 (sustitución).
  const PRIORITY_E_RELS = new Set(['01', '02', '03']);
  const prioritizedEntries =
    tipoComprobante === 'E'
      ? [
          ...relEntries.filter((e) => PRIORITY_E_RELS.has(e.tipoRelacion)),
          ...relEntries.filter((e) => !PRIORITY_E_RELS.has(e.tipoRelacion) && e.tipoRelacion !== '04'),
          ...relEntries.filter((e) => e.tipoRelacion === '04')
        ]
      : relEntries;
  let uuidsRelacionados = Array.from(new Set(prioritizedEntries.map((e) => e.uuid)));
  let uuidRelacionado: string | null = uuidsRelacionados[0] || null;
  let taxBreakdown: CfdiTaxBreakdown | null = null;
  let relatedDocs: CfdiRelatedDoc[] | null = null;

  if (tipoComprobante === 'P') {
    const p20 = parsePago20(comprobante, uuidRelacionado);
    fechaPago = p20.fechaPago;
    subtotal = p20.subtotal;
    ivaTrasladado = p20.ivaTrasladado;
    isrRetenido = p20.isrRetenido;
    ivaRetenido = p20.ivaRetenido;
    total = p20.total;
    formaPago = p20.formaPago;
    moneda = p20.moneda;
    tipoCambio = p20.tipoCambio;
    tipoCambioInvalido = p20.tipoCambioInvalido;
    uuidRelacionado = p20.uuidRelacionado;
    if (p20.uuidsRelacionados.length > 0) uuidsRelacionados = p20.uuidsRelacionados;
    taxBreakdown = p20.taxBreakdown;
    relatedDocs = p20.relatedDocs;
    rawMetodo = 'PUE';
  } else if (tipoComprobante === 'N') {
    const nom = parseNomina12(comprobante, subtotal, descuento);
    fechaPago = nom.fechaPago;
    subtotal = nom.subtotal;
    isrRetenido = nom.isrRetenido;
    descuento = nom.descuento;
    total = nom.total;
    otrosPagosNomina = nom.otrosPagosNomina;
    rawMetodo = 'PUE';
    formaPago = '99';
  } else if (tipoComprobante === 'T') {
    subtotal = 0;
    descuento = 0;
    total = 0;
    rawMetodo = 'PUE';
    formaPago = '99';
  } else {
    const imp = parseStandardImpuestosAndBreakdown(comprobante, subtotal - descuento);
    ivaTrasladado = imp.ivaTrasladado;
    isrRetenido = imp.isrRetenido;
    ivaRetenido = imp.ivaRetenido;
    taxBreakdown = imp.taxBreakdown;
    if (tipoComprobante === 'E' && uuidsRelacionados.length > 1) {
      relatedDocs = uuidsRelacionados.map((u) => ({
        idDocumento: u,
        numParcialidad: 1,
        impSaldoAnt: 0,
        impPagado: 0,
        impSaldoInsoluto: 0,
        monedaDr: moneda
      }));
    }
  }

  const descriptions = conceptos.map((c) => attr(c, 'Descripcion')).filter(Boolean);
  const metodoPago = rawMetodo === 'PPD' ? 'PPD' : 'PUE';
  const rawExp = attr(comprobante, 'Exportacion').trim();
  const exportacion = (['01', '02', '03', '04'].includes(rawExp) ? rawExp : '01') as '01' | '02' | '03' | '04';
  const igNode = findFirst(comprobante, 'InformacionGlobal');
  const informacionGlobal = igNode
    ? {
        periodicidad: attr(igNode, 'Periodicidad'),
        meses: attr(igNode, 'Meses'),
        anio: attr(igNode, 'Año') || attr(igNode, 'Anio')
      }
    : null;
  const cpNode = findFirst(comprobante, 'CartaPorte');
  const cpVersion = cpNode ? attr(cpNode, 'Version') || '3.1' : '';
  const cpId = cpNode ? attr(cpNode, 'IdCCP') : '';
  const cpDistRaw = cpNode ? attr(cpNode, 'TotalDistRec') : '';
  const cpDist = cpDistRaw ? parseFloat(cpDistRaw) : Number.NaN;
  const ID_CCP_RE =
    /^CCC[0-9A-Fa-f]{5}-[0-9A-Fa-f]{4}-4[0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}$/;
  const cartaPorte = cpNode
    ? {
        version: cpVersion,
        idCcp: cpId,
        idCcpValid: (cpVersion === '3.1' || cpVersion === '3.0') && ID_CCP_RE.test(cpId),
        transpInternac: attr(cpNode, 'TranspInternac') || 'No',
        ...(Number.isFinite(cpDist) ? { totalDistRec: round2(cpDist) } : {})
      }
    : null;

  return {
    uuid,
    fecha,
    ...(fechaPago ? { fechaPago } : {}),
    tipoComprobante,
    serie: attr(comprobante, 'Serie'),
    folio: attr(comprobante, 'Folio'),
    emisorRfc: attr(emisor, 'Rfc').toUpperCase() || 'XAXX010101000',
    emisorNombre: attr(emisor, 'Nombre') || 'Emisor CFDI',
    receptorRfc: attr(receptor, 'Rfc').toUpperCase() || 'XAXX010101000',
    receptorNombre: attr(receptor, 'Nombre') || 'Receptor CFDI',
    conceptoPrincipal:
      descriptions.join(' + ') ||
      (tipoComprobante === 'P'
        ? 'Complemento de Recepción de Pagos 2.0'
        : tipoComprobante === 'T'
          ? 'CFDI de Traslado / Carta Porte'
          : 'Operación comercial amparada por CFDI 4.0'),
    claveProdServ: attr(firstConcepto, 'ClaveProdServ') || '80101500',
    moneda,
    tipoCambio,
    ...(tipoCambioInvalido ? { tipoCambioInvalido: true } : {}),
    subtotal: round2(subtotal),
    descuento: round2(descuento),
    ivaTrasladado: round2(ivaTrasladado),
    isrRetenido: round2(isrRetenido),
    ivaRetenido: round2(ivaRetenido),
    total: round2(total),
    metodoPago,
    formaPago,
    usoCfdi:
      attr(receptor, 'UsoCFDI') ||
      (tipoComprobante === 'P' ? 'CP01' : tipoComprobante === 'T' ? 'S01' : 'G03'),
    uuidRelacionado,
    ...(uuidsRelacionados.length > 0 ? { uuidsRelacionados } : {}),
    ...(otrosPagosNomina !== undefined ? { otrosPagosNomina } : {}),
    taxBreakdown,
    relatedDocs,
    exportacion,
    ...(informacionGlobal ? { informacionGlobal } : {}),
    ...(cartaPorte ? { cartaPorte } : {})
  };
}
