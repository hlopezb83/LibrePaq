import type { CfdiTaxBreakdown, XmlReader } from './cfdi-types.ts';

export function calcularNomina<Node>(
  reader: XmlReader<Node>, nominas: Node[], baseSubtotal: number, baseDescuento: number, round = reader.round2
) {
  const { getAttr, numAttr, findNode } = reader;
  const fechaPago = nominas.map(n => getAttr(n, 'FechaPago')).find(Boolean)?.slice(0, 10) || null;
  let hasPercepciones = false;
  let percepciones = 0;
  let otrosPagos = 0;
  let deducciones = 0;
  let retenciones = 0;
  let otrasDeducciones = 0;
  for (const nomina of nominas) {
    const ded = findNode(nomina, 'Deducciones');
    const raw = getAttr(nomina, 'TotalPercepciones');
    if (raw !== '') {
      hasPercepciones = true;
      percepciones += parseFloat(raw) || 0;
    }
    otrosPagos += numAttr(nomina, 'TotalOtrosPagos');
    deducciones += numAttr(nomina, 'TotalDeducciones');
    retenciones += numAttr(ded, 'TotalImpuestosRetenidos');
    otrasDeducciones += numAttr(ded, 'TotalOtrasDeducciones');
  }

  const subtotal = round(hasPercepciones ? percepciones + otrosPagos : baseSubtotal);
  const isrRetenido = round(retenciones);
  const descuento = round(otrasDeducciones > 0 ? otrasDeducciones :
    deducciones > 0 ? Math.max(0, deducciones - isrRetenido) : baseDescuento);
  const total = round(subtotal - isrRetenido - descuento);
  return { fechaPago, subtotal, isrRetenido, descuento, total, otrosPagosNomina: round(otrosPagos) };
}

interface NodosFiscales<Node> {
  comprobante: Node;
  conceptos: Node[];
  globalImp: Node | null;
  impuestosConceptos: Node[];
}

export function calcularImpuestos<Node>(
  { getAttr: attr, numAttr, findNodes: findAll, round2 }: XmlReader<Node>,
  { comprobante, conceptos, globalImp, impuestosConceptos }: NodosFiscales<Node>,
  netSubtotal: number, iva: 'todos' | 'clasificados', ivaFallback?: number
) {
  const rootTraslados = globalImp ? findAll(globalImp, 'Traslado') : [];
  const traslados = rootTraslados.length ? rootTraslados : impuestosConceptos.flatMap(n => findAll(n, 'Traslado'));
  let ivaTotal = 0;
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
      ivaTotal += importe;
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

  // La app suma todo el IVA del documento. Edge solo toma los traslados clasificados.
  if (iva === 'todos') ivaTrasladado = ivaTotal;
  if (!traslados.length && globalImp) ivaTrasladado = numAttr(globalImp, 'TotalImpuestosTrasladados');
  if (ivaFallback !== undefined) ivaTrasladado = ivaFallback;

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
      : impuestosConceptos.flatMap(n => findAll(n, 'Retencion'));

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

  const taxBreakdown: CfdiTaxBreakdown & { localRetenido?: number; localTrasladado?: number } = {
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

  return { ivaTrasladado, isrRetenido, ivaRetenido, taxBreakdown };
}
