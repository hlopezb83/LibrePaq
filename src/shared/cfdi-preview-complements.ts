import { findNode, findNodes, getAttr, round2, type XmlNode } from './cfdi-xml-nodes';
import type { CfdiCartaPorte, CfdiInformacionGlobal } from './types';

export interface CfdiPreviewDrTaxItem {
  tipo: 'Traslado' | 'Retencion';
  impuesto: string;
  base: number;
  tipoFactor: string;
  tasaOCuota: string;
  importe: number;
}

export interface CfdiPreviewDoctoRelacionado {
  idDocumento: string;
  serie: string;
  folio: string;
  monedaDr: string;
  equivalenciaDr: string;
  numParcialidad: string;
  impSaldoAnt: number;
  impPagado: number;
  impSaldoInsoluto: number;
  objetoImpDr?: string;
  impuestosDr?: CfdiPreviewDrTaxItem[];
}

export interface CfdiPreviewPagoItem {
  fechaPago: string;
  formaDePagoP: string;
  monedaP: string;
  tipoCambioP: string;
  monto: number;
  numOperacion: string;
  doctosRelacionados: CfdiPreviewDoctoRelacionado[];
}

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

function parseNum(raw: string, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function extractPagosComplemento(comprobante: XmlNode): CfdiPreviewPagoItem[] | undefined {
  const pagoNodes = findNodes(comprobante, 'Pago');
  if (pagoNodes.length === 0) return undefined;
  return pagoNodes.map((p) => {
    const doctos = findNodes(p, 'DoctoRelacionado').map((d) => {
      const trasladosDr = findNodes(d, 'TrasladoDR').map(
        (t): CfdiPreviewDrTaxItem => ({
          tipo: 'Traslado',
          impuesto: getAttr(t, 'ImpuestoDR') || '002',
          base: round2(parseNum(getAttr(t, 'BaseDR'), 0)),
          tipoFactor: getAttr(t, 'TipoFactorDR') || 'Tasa',
          tasaOCuota: getAttr(t, 'TasaOCuotaDR'),
          importe: round2(parseNum(getAttr(t, 'ImporteDR'), 0))
        })
      );
      const retencionesDr = findNodes(d, 'RetencionDR').map(
        (r): CfdiPreviewDrTaxItem => ({
          tipo: 'Retencion',
          impuesto: getAttr(r, 'ImpuestoDR') || '001',
          base: round2(parseNum(getAttr(r, 'BaseDR'), 0)),
          tipoFactor: getAttr(r, 'TipoFactorDR') || 'Tasa',
          tasaOCuota: getAttr(r, 'TasaOCuotaDR'),
          importe: round2(parseNum(getAttr(r, 'ImporteDR'), 0))
        })
      );
      const impuestosDr = [...trasladosDr, ...retencionesDr];
      const objetoImpDr = getAttr(d, 'ObjetoImpDR') || undefined;
      return {
        idDocumento: getAttr(d, 'IdDocumento').toUpperCase(),
        serie: getAttr(d, 'Serie'),
        folio: getAttr(d, 'Folio'),
        monedaDr: getAttr(d, 'MonedaDR') || 'MXN',
        equivalenciaDr: getAttr(d, 'EquivalenciaDR') || getAttr(d, 'TipoCambioDR') || '1',
        numParcialidad: getAttr(d, 'NumParcialidad') || '1',
        impSaldoAnt: round2(parseNum(getAttr(d, 'ImpSaldoAnt'), 0)),
        impPagado: round2(parseNum(getAttr(d, 'ImpPagado'), 0)),
        impSaldoInsoluto: round2(parseNum(getAttr(d, 'ImpSaldoInsoluto'), 0)),
        ...(objetoImpDr ? { objetoImpDr } : {}),
        ...(impuestosDr.length > 0 ? { impuestosDr } : {})
      };
    });
    return {
      fechaPago: getAttr(p, 'FechaPago'),
      formaDePagoP: getAttr(p, 'FormaDePagoP'),
      monedaP: getAttr(p, 'MonedaP') || 'MXN',
      tipoCambioP: getAttr(p, 'TipoCambioP') || '1',
      monto: round2(parseNum(getAttr(p, 'Monto'), 0)),
      numOperacion: getAttr(p, 'NumOperacion'),
      doctosRelacionados: doctos
    };
  });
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
