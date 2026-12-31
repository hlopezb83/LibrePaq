import type { XmlReader } from './cfdi-types.ts';

export function leerRelacionesCfdi<Node>(
  { findNodes, getAttr }: XmlReader<Node>, comprobante: Node, tipoComprobante: string
) {
  const relGroups = findNodes(comprobante, 'CfdiRelacionados');
  const relEntries: Array<{ tipoRelacion: string; uuid: string }> = [];
  for (const group of relGroups.length ? relGroups : [comprobante]) {
    const tipoRelacion = relGroups.length ? getAttr(group, 'TipoRelacion').trim() : '';
    for (const n of findNodes(group, 'CfdiRelacionado')) {
      const uuid = getAttr(n, 'UUID').toUpperCase();
      if (uuid) relEntries.push({ tipoRelacion, uuid });
    }
  }
  // En las notas de crédito la sustitución (04) va después de los comprobantes afectados.
  const PRIORITY_E_RELS = new Set(['01', '02', '03']);
  const prioritizedEntries =
    tipoComprobante === 'E'
      ? [
          ...relEntries.filter((e) => PRIORITY_E_RELS.has(e.tipoRelacion)),
          ...relEntries.filter((e) => !PRIORITY_E_RELS.has(e.tipoRelacion) && e.tipoRelacion !== '04'),
          ...relEntries.filter((e) => e.tipoRelacion === '04')
        ]
      : relEntries;
  return Array.from(new Set(prioritizedEntries.map((e) => e.uuid)));
}

export function leerDatosTransporteYExportacion<Node>(
  { findNode, getAttr, round2 }: XmlReader<Node>, comprobante: Node
) {
  const rawExp = getAttr(comprobante, 'Exportacion').trim();
  const exportacion: '01' | '02' | '03' | '04' = rawExp === '02' || rawExp === '03' || rawExp === '04' ? rawExp : '01';
  const igNode = findNode(comprobante, 'InformacionGlobal');
  const informacionGlobal = igNode
    ? {
        periodicidad: getAttr(igNode, 'Periodicidad'),
        meses: getAttr(igNode, 'Meses'),
        anio: getAttr(igNode, 'Año') || getAttr(igNode, 'Anio')
      }
    : null;
  const cpNode = findNode(comprobante, 'CartaPorte');
  const cpDistRaw = cpNode ? getAttr(cpNode, 'TotalDistRec') : '';
  const cpDist = cpDistRaw ? Number.parseFloat(cpDistRaw) : Number.NaN;
  const cpId = cpNode ? getAttr(cpNode, 'IdCCP') : '';
  const cpVersion = cpNode ? getAttr(cpNode, 'Version') || '3.1' : '';
  const ID_CCP_RE =
    /^CCC[0-9A-Fa-f]{5}-[0-9A-Fa-f]{4}-4[0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}$/;
  const cartaPorte = cpNode
    ? {
        version: cpVersion,
        idCcp: cpId,
        idCcpValid: (cpVersion === '3.1' || cpVersion === '3.0') && ID_CCP_RE.test(cpId),
        transpInternac: getAttr(cpNode, 'TranspInternac') || 'No',
        ...(Number.isFinite(cpDist) ? { totalDistRec: round2(cpDist) } : {})
      }
    : null;
  return { exportacion, informacionGlobal, cartaPorte };
}
