import { stripXmlAddenda } from '../xml-utils';
import { toCents } from './invariants-and-math';

export interface NominaPayrollSplits {
  hasOtroPagoTags: boolean;
  /** `TipoOtroPago` 002 — Subsidio para el empleo (110-01-001). */
  subsidioCents: number;
  /** `TipoOtroPago` 001/004/005 — Reintegros / compensaciones de ISR (216-01-001). */
  isrReintegroCents: number;
  /** `TipoOtroPago` 003 — Viáticos entregados (107-01-001). */
  viaticosCents: number;
  /** Otros pagos sin clasificación específica (gasto de sueldos). */
  otherPagosCents: number;
  hasDeduccionTags: boolean;
  imssObreroCents: number;
  /** `TipoDeduccion` 009/010 — pasivo 211-01-001. */
  deduccion211Cents: number;
  /** `TipoDeduccion` 012 — deudores diversos 107-01-001. */
  deduccion107Cents: number;
  otherNonIsrDeduccionesCents: number;
}

const ISR_REINTEGRO_TIPOS = new Set(['001', '004', '005']);
const DED_211_TIPOS = new Set(['009', '010']);

function readAttr(attrs: string, name: string): string {
  return new RegExp(`${name}=["']([^"']+)["']`, 'i').exec(attrs)?.[1] ?? '';
}

function readImporte(attrs: string): number {
  return Number.parseFloat(/Importe=["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs)?.[1] ?? '0') || 0;
}

/**
 * Ronda 16 (P0-18): recorre TODOS los nodos `OtroPago` / `Deduccion` del XML (uno o varios
 * `<nomina12:Nomina>`) y los clasifica por cuenta contable destino.
 */
export function extractNominaPayrollSplits(xmlRaw: string): NominaPayrollSplits {
  const clean = stripXmlAddenda(xmlRaw || '');
  const out: NominaPayrollSplits = {
    hasOtroPagoTags: false,
    subsidioCents: 0,
    isrReintegroCents: 0,
    viaticosCents: 0,
    otherPagosCents: 0,
    hasDeduccionTags: false,
    imssObreroCents: 0,
    deduccion211Cents: 0,
    deduccion107Cents: 0,
    otherNonIsrDeduccionesCents: 0
  };
  const otroRe = /<(?:[a-z0-9_]+:)?OtroPago\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = otroRe.exec(clean)) !== null) {
    out.hasOtroPagoTags = true;
    const attrs = m[1] ?? '';
    const tipo = readAttr(attrs, 'TipoOtroPago');
    const cents = toCents(readImporte(attrs));
    if (tipo === '002') out.subsidioCents += cents;
    else if (ISR_REINTEGRO_TIPOS.has(tipo)) out.isrReintegroCents += cents;
    else if (tipo === '003') out.viaticosCents += cents;
    else out.otherPagosCents += cents;
  }

  const dedRe = /<(?:[a-z0-9_]+:)?Deduccion\b([^>]*)\/?>/gi;
  while ((m = dedRe.exec(clean)) !== null) {
    out.hasDeduccionTags = true;
    const attrs = m[1] ?? '';
    const tipo = readAttr(attrs, 'TipoDeduccion');
    const cents = toCents(readImporte(attrs));
    if (tipo === '002') continue;
    if (tipo === '001') out.imssObreroCents += cents;
    else if (DED_211_TIPOS.has(tipo)) out.deduccion211Cents += cents;
    else if (tipo === '012') out.deduccion107Cents += cents;
    else out.otherNonIsrDeduccionesCents += cents;
  }
  return out;
}
