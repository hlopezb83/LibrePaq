import { leerPagos } from '../../supabase/functions/_shared/cfdi-pago20';
import { findNodes, xmlReader, type XmlNode } from './cfdi-xml-nodes';

export function parsePago20Complement(doc: XmlNode, fallbackUuidRel: string | null) {
  return leerPagos(xmlReader, doc, findNodes(doc, 'Totales')[0] ?? null, fallbackUuidRel);
}
