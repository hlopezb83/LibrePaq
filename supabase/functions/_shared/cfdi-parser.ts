import { leerRelacionesCfdi, leerDatosTransporteYExportacion } from './cfdi-relaciones.ts';
import { leerPagos } from './cfdi-pago20.ts';
import type { calcularImpuestos } from './cfdi-impuestos.ts';
import type { PagoReader } from './cfdi-pago-impuestos.ts';

function calcularNomina<Node>(
  reader: PagoReader<Node>, nominas: Node[], baseSubtotal: number, baseDescuento: number, round: (n: number) => number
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

interface Encabezado<Node, Tipo> {
  comprobante: Node;
  emisor: Node | null;
  receptor: Node | null;
  conceptos: Node[];
  fecha: string;
  tipoComprobante: Tipo;
  uuid: string;
}

export function interpretarCfdi<Node, Tipo extends string>(
  reader: PagoReader<Node>,
  { comprobante, emisor, receptor, conceptos, fecha, tipoComprobante, uuid }: Encabezado<Node, Tipo>,
  impuestos: (doc: Node, netSubtotal: number) => ReturnType<typeof calcularImpuestos>
) {
  const { findNodes, findNode, getAttr, numAttr } = reader;
  const local = reader.mode === 'app';
  const redondear = local ? (n: number) => Number(n.toFixed(2)) : reader.round2;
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
  let otrosPagosNomina = local ? 0 : undefined;
  let rawMetodo = (getAttr(comprobante, 'MetodoPago') || 'PUE').toUpperCase();
  let formaPago = getAttr(comprobante, 'FormaPago') || '03';
  const rawMoneda = getAttr(comprobante, 'Moneda').toUpperCase();
  let moneda = rawMoneda && rawMoneda !== 'XXX' ? rawMoneda : 'MXN';
  const parsedTcHeader = parseFloat(getAttr(comprobante, 'TipoCambio'));
  let tipoCambioInvalido =
    Boolean(rawMoneda) &&
    rawMoneda !== 'MXN' &&
    rawMoneda !== 'XXX' &&
    (!Number.isFinite(parsedTcHeader) || parsedTcHeader <= 0);
  let tipoCambio =
    moneda === 'MXN' ? 1 : Number.isFinite(parsedTcHeader) && parsedTcHeader > 0 ? parsedTcHeader : 1;

  let uuidsRelacionados = leerRelacionesCfdi(reader, comprobante, tipoComprobante);
  let uuidRelacionado: string | null = uuidsRelacionados[0] || null;
  let taxBreakdown = null;
  let relatedDocs = null;

  if (tipoComprobante === 'P') {
    const totals = local ? findNodes(comprobante, 'Totales')[0] ?? null : findNode(comprobante, 'Totales');
    const pago = leerPagos(reader, comprobante, totals, uuidRelacionado);
    ({ fechaPago, subtotal, ivaTrasladado, isrRetenido, ivaRetenido, total, formaPago, moneda,
      tipoCambio, tipoCambioInvalido, uuidRelacionado, taxBreakdown, relatedDocs } = pago);
    if (pago.uuidsRelacionados.length) uuidsRelacionados = pago.uuidsRelacionados;
    rawMetodo = 'PUE';
  } else if (tipoComprobante === 'N') {
    const nominas = findNodes(comprobante, 'Nomina');
    ({ fechaPago, subtotal, isrRetenido, descuento, total, otrosPagosNomina } =
      calcularNomina(reader, nominas, subtotal, descuento, redondear));
    rawMetodo = 'PUE';
    formaPago = '99';
  } else if (tipoComprobante === 'T') {
    subtotal = 0;
    descuento = 0;
    total = 0;
    rawMetodo = 'PUE';
    formaPago = '99';
  } else {
    ({ ivaTrasladado, isrRetenido, ivaRetenido, taxBreakdown } = impuestos(comprobante, subtotal - descuento));
    if (tipoComprobante === 'E' && uuidsRelacionados.length > 1) {
      relatedDocs = uuidsRelacionados.map(idDocumento => ({
        idDocumento,
        numParcialidad: 1,
        impSaldoAnt: 0,
        impPagado: 0,
        impSaldoInsoluto: 0,
        monedaDr: moneda
      }));
    }
  }

  const firstConcepto = conceptos[0] ?? null;
  const descriptions = conceptos.map((c) => getAttr(c, 'Descripcion')).filter(Boolean);
  const metodoPago: 'PUE' | 'PPD' = rawMetodo === 'PPD' ? 'PPD' : 'PUE';
  const { exportacion, informacionGlobal, cartaPorte } = leerDatosTransporteYExportacion(reader, comprobante);
  return {
    uuid,
    fecha,
    ...(fechaPago ? { fechaPago } : {}),
    tipoComprobante,
    serie: getAttr(comprobante, 'Serie'),
    folio: getAttr(comprobante, 'Folio'),
    emisorRfc: getAttr(emisor, 'Rfc').toUpperCase() || 'XAXX010101000',
    emisorNombre: getAttr(emisor, 'Nombre') || 'Emisor CFDI',
    receptorRfc: getAttr(receptor, 'Rfc').toUpperCase() || 'XAXX010101000',
    receptorNombre: getAttr(receptor, 'Nombre') || 'Receptor CFDI',
    conceptoPrincipal:
      descriptions.join(' + ') ||
      (tipoComprobante === 'P'
        ? 'Complemento de Recepción de Pagos 2.0'
        : tipoComprobante === 'T'
          ? 'CFDI de Traslado / Carta Porte'
          : 'Operación comercial amparada por CFDI 4.0'),
    claveProdServ: getAttr(firstConcepto, 'ClaveProdServ') || '80101500',
    moneda,
    tipoCambio,
    ...(tipoCambioInvalido ? { tipoCambioInvalido: true } : {}),
    subtotal: redondear(subtotal),
    descuento: redondear(descuento),
    ivaTrasladado: redondear(ivaTrasladado),
    isrRetenido: redondear(isrRetenido),
    ivaRetenido: redondear(ivaRetenido),
    total: redondear(total),
    metodoPago,
    formaPago,
    usoCfdi:
      getAttr(receptor, 'UsoCFDI') ||
      (tipoComprobante === 'P' ? 'CP01' : tipoComprobante === 'T' ? 'S01' : 'G03'),
    uuidRelacionado,
    ...(uuidsRelacionados.length ? { uuidsRelacionados } : local ? { uuidsRelacionados: undefined } : {}),
    ...(otrosPagosNomina !== undefined ? { otrosPagosNomina } : {}),
    taxBreakdown,
    relatedDocs,
    exportacion,
    ...(informacionGlobal ? { informacionGlobal } : {}),
    ...(cartaPorte ? { cartaPorte } : {})
  };
}
