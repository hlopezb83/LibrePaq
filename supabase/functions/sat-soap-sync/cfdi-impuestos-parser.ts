import {
  type CfdiTaxBreakdown,
  type XmlElementNode,
  attr,
  findAll,
  findDirectChildren,
  findFirst,
  numAttr,
  round2
} from './cfdi-xml-tree.ts';

export function parseNomina12(comprobante: XmlElementNode, baseSubtotal: number, baseDescuento: number) {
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

export function parseStandardImpuestosAndBreakdown(comprobante: XmlElementNode, netSubtotal: number) {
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
