import { leerPagos } from '../_shared/cfdi-pago20.ts';
import { findFirst, xmlReader, type XmlElementNode } from './cfdi-xml-tree.ts';

export function parsePago20(comprobante: XmlElementNode, fallbackUuidRel: string | null) {
  const totals = findFirst(comprobante, 'Totales');
  const { relatedDocs, taxBreakdown, ...header } = leerPagos(xmlReader, comprobante, totals, fallbackUuidRel);
  return { ...header, taxBreakdown, relatedDocs };
}
