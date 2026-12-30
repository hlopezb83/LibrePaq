import { calcularImpuestos, calcularNomina } from '../_shared/cfdi-impuestos.ts';
import { findDirectChildren, findFirst, round2, xmlReader, type XmlElementNode } from './cfdi-xml-tree.ts';

export function parseNomina12(comprobante: XmlElementNode, baseSubtotal: number, baseDescuento: number) {
  return calcularNomina(xmlReader, xmlReader.findNodes(comprobante, 'Nomina'), baseSubtotal, baseDescuento);
}

export function parseStandardImpuestosAndBreakdown(comprobante: XmlElementNode, netSubtotal: number) {
  const conceptos = findDirectChildren(findFirst(comprobante, 'Conceptos'), 'Concepto');
  const globalImp = findDirectChildren(comprobante, 'Impuestos').at(-1) ?? null;
  const impuestosConceptos = conceptos.flatMap(c => findFirst(c, 'Impuestos') ?? []);
  const { ivaTrasladado, isrRetenido, ivaRetenido, taxBreakdown } = calcularImpuestos(
    xmlReader, { comprobante, conceptos, globalImp, impuestosConceptos }, netSubtotal, 'clasificados'
  );
  return {
    ivaTrasladado: round2(ivaTrasladado),
    isrRetenido: round2(isrRetenido),
    ivaRetenido: round2(ivaRetenido),
    taxBreakdown
  };
}
