import { calcularImpuestos, calcularNomina } from '../../supabase/functions/_shared/cfdi-impuestos';
import type { CfdiTaxBreakdown } from './types';
import { findNode, findNodes, getAttr, xmlReader, type XmlNode } from './cfdi-xml-nodes';
import { stripXmlAddenda } from './xml-utils';

export function extractNominaTipoRegimen(xmlRaw?: string | null): string {
  if (!xmlRaw) return '';
  const clean = stripXmlAddenda(xmlRaw);
  const nomMatch = /<(?:[A-Za-z_][\w.-]*:)?Nomina\b[\s\S]*$/i.exec(clean);
  const scope = nomMatch ? nomMatch[0] : clean;
  const m = /<(?:[A-Za-z_][\w.-]*:)?Receptor\b[^>]*\bTipoRegimen\s*=\s*["']([^"']+)["']/i.exec(scope);
  return m?.[1]?.trim() ?? '';
}

export function parseNomina12Complement(doc: XmlNode, baseSubtotal: number, baseDescuento = 0) {
  // Ronda 16 (P0-18): iterar TODOS los nodos <nomina12:Nomina> y acumular sus totales.
  const nominaNodes = findNodes(doc, 'Nomina');
  if (nominaNodes.length === 0) {
    const single = findNode(doc, 'Nomina');
    if (single) nominaNodes.push(single);
  }
  const tipoRegimenNomina = nominaNodes
    .map(n => getAttr(findNode(n, 'Receptor'), 'TipoRegimen').trim()).find(Boolean);
  const totals = calcularNomina(xmlReader, nominaNodes, baseSubtotal, baseDescuento, n => Number(n.toFixed(2)));
  return tipoRegimenNomina ? { ...totals, tipoRegimenNomina } : totals;
}

export function parseStandardImpuestos(doc: XmlNode, netSubtotal: number, ivaFallback?: number) {
  const comprobante = findNode(doc, 'Comprobante') ?? doc;
  const raw = comprobante['Impuestos'];
  const globalImp = Array.isArray(raw)
    ? ((raw.at(-1) as XmlNode) ?? null)
    : raw && typeof raw === 'object' ? raw as XmlNode : null;
  const items = comprobante['Conceptos'] ?? doc['Conceptos'];
  const conceptos = items ? findNodes(items, 'Concepto') : [];
  const impuestosConceptos = items ? findNodes(items, 'Impuestos') : [];
  return calcularImpuestos(xmlReader, { comprobante, conceptos, globalImp, impuestosConceptos }, netSubtotal, 'todos', ivaFallback);
}

export function extractCfdiTaxBreakdown(doc: XmlNode, subtotalFallback: number, ivaFallback: number): CfdiTaxBreakdown {
  return parseStandardImpuestos(doc, subtotalFallback, ivaFallback).taxBreakdown;
}
