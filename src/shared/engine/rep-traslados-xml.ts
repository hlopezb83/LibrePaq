import { stripXmlAddenda } from '../xml-utils';
import { toCents } from './invariants-and-math';

export function parseXmlTrasladoDrIvaMxnByDocIndex(xmlRaw: string, headerCur: string, headerTc: number): Map<number, number> {
  const result = new Map<number, number>();
  if (!xmlRaw || !xmlRaw.includes('TrasladoDR')) return result;
  const clean = stripXmlAddenda(xmlRaw);
  const pagoTagRe = /<(?:[A-Za-z_][\w.-]*:)?Pago\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?Pago\s*>/gi;
  let drGlobalIdx = 0;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pagoTagRe.exec(clean)) !== null) {
    const pAttrs = pMatch[1] ?? '';
    const pCur = (/MonedaP=["']([^"']+)["']/i.exec(pAttrs)?.[1] ?? headerCur).toUpperCase();
    const rawTcP = Number.parseFloat(/TipoCambioP=["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(pAttrs)?.[1] ?? '');
    const pTc = pCur === 'MXN' ? 1 : Number.isFinite(rawTcP) && rawTcP > 0 ? rawTcP : headerTc;
    const drRe = /<(?:[A-Za-z_][\w.-]*:)?DoctoRelacionado\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?DoctoRelacionado\s*>)/gi;
    let dMatch: RegExpExecArray | null;
    while ((dMatch = drRe.exec(pMatch[2] ?? '')) !== null) {
      const drAttrs = dMatch[1] ?? '';
      if (!/IdDocumento=["']([^"']+)["']/i.exec(drAttrs)?.[1]?.trim()) continue;
      const drCur = (/MonedaDR=["']([^"']+)["']/i.exec(drAttrs)?.[1] ?? pCur).toUpperCase();
      const eqDr = Number.parseFloat(/EquivalenciaDR=["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(drAttrs)?.[1] ?? '');
      let ivaInDr = 0;
      const tRe = /<(?:[A-Za-z_][\w.-]*:)?TrasladoDR\b([^>]*)\/?>/gi;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = tRe.exec(dMatch[2] ?? '')) !== null) {
        const tAttrs = tMatch[1] ?? '';
        const imp = /ImpuestoDR=["']([^"']+)["']/i.exec(tAttrs)?.[1] ?? '';
        const factor = /TipoFactorDR=["']([^"']+)["']/i.exec(tAttrs)?.[1] ?? '';
        const impVal = Number.parseFloat(/ImporteDR=["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(tAttrs)?.[1] ?? '0') || 0;
        if ((imp === '002' || imp === '') && factor !== 'Exento' && impVal > 0) ivaInDr += impVal;
      }
      if (ivaInDr > 0) {
        const invalidMxnDrEq = drCur === 'MXN' && headerCur === 'MXN' && pCur !== 'MXN' && (!Number.isFinite(eqDr) || eqDr <= 0 || Math.abs(eqDr - 1) < 1e-6);
        const payFactor = invalidMxnDrEq ? 1 : pCur !== drCur && Number.isFinite(eqDr) && eqDr > 0 ? pTc / eqDr : drCur === 'MXN' ? 1 : pTc;
        result.set(drGlobalIdx, Math.round(toCents(ivaInDr) * payFactor));
      }
      drGlobalIdx += 1;
    }
  }
  return result;
}
