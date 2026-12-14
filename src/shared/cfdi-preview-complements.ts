import { findNode, findNodes, getAttr, round2, type XmlNode } from './cfdi-xml-nodes';
import type { CfdiCartaPorte, CfdiInformacionGlobal } from './types';
import { parseNum } from './cfdi-preview-payments';
export { type CfdiPreviewDrTaxItem, type CfdiPreviewDoctoRelacionado, type CfdiPreviewPagoItem, extractPagosComplemento } from './cfdi-preview-payments';

export interface CfdiPreviewNominaPercepcion {
  tipoPercepcion: string;
  clave: string;
  concepto: string;
  importeGravado: number;
  importeExento: number;
}

export interface CfdiPreviewNominaDeduccion {
  tipoDeduccion: string;
  clave: string;
  concepto: string;
  importe: number;
}

export interface CfdiPreviewNominaOtroPago {
  tipoOtroPago: string;
  clave: string;
  concepto: string;
  importe: number;
  subsidioCausado?: number;
}

export interface CfdiPreviewNomina {
  version: string;
  tipoNomina: string;
  fechaPago: string;
  fechaInicialPago: string;
  fechaFinalPago: string;
  numDiasPagados: number;
  totalPercepciones: number;
  totalDeducciones: number;
  totalOtrosPagos: number;
  subsidioEfectivo: number;
  subsidioCausado: number;
  numEmpleado: string;
  curp: string;
  numSeguridadSocial: string;
  puesto: string;
  departamento: string;
  salarioDiarioIntegrado: number;
  percepciones?: CfdiPreviewNominaPercepcion[];
  deducciones?: CfdiPreviewNominaDeduccion[];
  otrosPagos?: CfdiPreviewNominaOtroPago[];
}

export interface CfdiPreviewLocalTaxItem {
  tipo: 'Traslado' | 'Retencion';
  impuesto: string;
  tasa: string;
  importe: number;
}

export function extractNominaComplemento(comprobante: XmlNode): CfdiPreviewNomina | undefined {
  const complemento = findNode(comprobante, 'Complemento') ?? comprobante;
  const nominas = findNodes(complemento, 'Nomina');
  if (nominas.length === 0) return undefined;
  const firstNomina = nominas[0]!;
  const nomReceptor = findNode(firstNomina, 'Receptor');

  const percepciones = nominas.flatMap((nomina) =>
    findNodes(nomina, 'Percepcion').map((p) => ({
      tipoPercepcion: getAttr(p, 'TipoPercepcion'),
      clave: getAttr(p, 'Clave'),
      concepto: getAttr(p, 'Concepto'),
      importeGravado: round2(parseNum(getAttr(p, 'ImporteGravado'), 0)),
      importeExento: round2(parseNum(getAttr(p, 'ImporteExento'), 0))
    }))
  );
  const deducciones = nominas.flatMap((nomina) =>
    findNodes(nomina, 'Deduccion').map((d) => ({
      tipoDeduccion: getAttr(d, 'TipoDeduccion'),
      clave: getAttr(d, 'Clave'),
      concepto: getAttr(d, 'Concepto'),
      importe: round2(parseNum(getAttr(d, 'Importe'), 0))
    }))
  );
  const otrosPagos = nominas.flatMap((nomina) =>
    findNodes(nomina, 'OtroPago').map((o) => {
      const subNode = findNode(o, 'SubsidioAlEmpleo');
      const subCausado = subNode ? round2(parseNum(getAttr(subNode, 'SubsidioCausado'), 0)) : undefined;
      return {
        tipoOtroPago: getAttr(o, 'TipoOtroPago'),
        clave: getAttr(o, 'Clave'),
        concepto: getAttr(o, 'Concepto'),
        importe: round2(parseNum(getAttr(o, 'Importe'), 0)),
        ...(subCausado !== undefined && subCausado > 0 ? { subsidioCausado: subCausado } : {})
      };
    })
  );

  const numDiasPagados = round2(nominas.reduce((s, n) => s + parseNum(getAttr(n, 'NumDiasPagados'), 0), 0));
  const totalPercepciones = round2(nominas.reduce((s, n) => s + parseNum(getAttr(n, 'TotalPercepciones'), 0), 0));
  const totalDeducciones = round2(nominas.reduce((s, n) => s + parseNum(getAttr(n, 'TotalDeducciones'), 0), 0));
  const totalOtrosPagos = round2(nominas.reduce((s, n) => s + parseNum(getAttr(n, 'TotalOtrosPagos'), 0), 0));
  const subsidioEfectivo = round2(
    otrosPagos.filter((o) => o.tipoOtroPago === '002').reduce((s, o) => s + o.importe, 0)
  );
  const subsidioCausado = round2(
    otrosPagos.reduce((s, o) => s + (o.subsidioCausado ?? 0), 0)
  );

  return {
    version: getAttr(firstNomina, 'Version') || '1.2',
    tipoNomina: getAttr(firstNomina, 'TipoNomina') || 'O',
    fechaPago: getAttr(firstNomina, 'FechaPago'),
    fechaInicialPago: getAttr(firstNomina, 'FechaInicialPago'),
    fechaFinalPago: getAttr(firstNomina, 'FechaFinalPago'),
    numDiasPagados,
    totalPercepciones,
    totalDeducciones,
    totalOtrosPagos,
    subsidioEfectivo,
    subsidioCausado,
    numEmpleado: getAttr(nomReceptor, 'NumEmpleado'),
    curp: getAttr(nomReceptor, 'Curp'),
    numSeguridadSocial: getAttr(nomReceptor, 'NumSeguridadSocial'),
    puesto: getAttr(nomReceptor, 'Puesto'),
    departamento: getAttr(nomReceptor, 'Departamento'),
    salarioDiarioIntegrado: round2(parseNum(getAttr(nomReceptor, 'SalarioDiarioIntegrado'), 0)),
    ...(percepciones.length > 0 ? { percepciones } : {}),
    ...(deducciones.length > 0 ? { deducciones } : {}),
    ...(otrosPagos.length > 0 ? { otrosPagos } : {})
  };
}

export function extractImpuestosLocales(comprobante: XmlNode): CfdiPreviewLocalTaxItem[] {
  const tras = findNodes(comprobante, 'TrasladosLocales').map(
    (n): CfdiPreviewLocalTaxItem => ({
      tipo: 'Traslado',
      impuesto: getAttr(n, 'ImpLocTrasladado') || 'Impuesto Local',
      tasa: getAttr(n, 'TasadeTraslado'),
      importe: round2(parseNum(getAttr(n, 'Importe'), 0))
    })
  );
  const ret = findNodes(comprobante, 'RetencionesLocales').map(
    (n): CfdiPreviewLocalTaxItem => ({
      tipo: 'Retencion',
      impuesto: getAttr(n, 'ImpLocRetenido') || 'Retención Local',
      tasa: getAttr(n, 'TasadeRetencion'),
      importe: round2(parseNum(getAttr(n, 'Importe'), 0))
    })
  );
  return [...tras, ...ret];
}

export function extractInformacionGlobal(comprobante: XmlNode): CfdiInformacionGlobal | undefined {
  const node = findNode(comprobante, 'InformacionGlobal');
  if (!node) return undefined;
  const periodicidad = getAttr(node, 'Periodicidad');
  const meses = getAttr(node, 'Meses');
  const anio = getAttr(node, 'Año') || getAttr(node, 'Anio');
  if (!periodicidad && !meses && !anio) return undefined;
  return { periodicidad, meses, anio };
}

const ID_CCP_RE =
  /^CCC[0-9A-Fa-f]{5}-[0-9A-Fa-f]{4}-4[0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}$/;

export function extractCartaPorteComplemento(comprobante: XmlNode): CfdiCartaPorte | undefined {
  const cp = findNode(comprobante, 'CartaPorte');
  if (!cp) return undefined;
  const version = getAttr(cp, 'Version') || '3.1';
  const idCcp = getAttr(cp, 'IdCCP');
  const rawDist = getAttr(cp, 'TotalDistRec');
  const parsedDist = rawDist ? Number.parseFloat(rawDist) : Number.NaN;
  const idCcpValid = (version === '3.1' || version === '3.0') && ID_CCP_RE.test(idCcp);
  const ubicaciones = findNodes(cp, 'Ubicacion');
  const hasOrigen = ubicaciones.some((u) => getAttr(u, 'TipoUbicacion').toLowerCase() === 'origen');
  const hasDestino = ubicaciones.some((u) => getAttr(u, 'TipoUbicacion').toLowerCase() === 'destino');
  const hasUbicacionesOrigenDestino = hasOrigen && hasDestino;
  const mercanciasNode = findNode(cp, 'Mercancias');
  const hasMercancias = Boolean(mercanciasNode && findNodes(mercanciasNode, 'Mercancia').length > 0);
  return {
    version,
    idCcp,
    idCcpValid,
    transpInternac: getAttr(cp, 'TranspInternac') || 'No',
    ...(Number.isFinite(parsedDist) ? { totalDistRec: round2(parsedDist) } : {}),
    hasUbicacionesOrigenDestino,
    hasMercancias,
    isComplete: idCcpValid && hasUbicacionesOrigenDestino && hasMercancias
  };
}
