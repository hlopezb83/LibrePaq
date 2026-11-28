import { stripXmlAddenda } from '../xml-utils';
import { toCents } from './invariants-and-math';

export interface RepDocRetentionXml {
  /** ISR retenido (`RetencionDR` 001) convertido a MXN al tipo de cambio de pago. */
  isrCents: number;
  /** IVA retenido (`RetencionDR` 002) convertido a MXN al tipo de cambio de pago. */
  ivaCents: number;
}

const tag = '(?:[A-Za-z_][\\w.-]*:)?';

function attr(attrs: string, name: string): string {
  return new RegExp(`${name}=["']([^"']+)["']`, 'i').exec(attrs)?.[1] ?? '';
}

/**
 * Ronda 16 (P1-04): lee `RetencionDR` por documento relacionado (clave = `IdDocumento`) cuando el
 * `relatedDocsMetaByUuid` no trae retenciones. Importes en MXN al tipo de cambio de pago.
 */
export function parseXmlRetencionDrByDocUuid(
  xmlRaw: string,
  headerCur: string,
  headerTc: number
): Map<string, RepDocRetentionXml> {
  const result = new Map<string, RepDocRetentionXml>();
  if (!xmlRaw || !xmlRaw.includes('RetencionDR')) return result;
  const clean = stripXmlAddenda(xmlRaw);
  const pagoRe = new RegExp(`<${tag}Pago\\b([^>]*)>([\\s\\S]*?)</${tag}Pago\\s*>`, 'gi');
  const drRe = new RegExp(
    `<${tag}DoctoRelacionado\\b([^>]*)(?:/>|>([\\s\\S]*?)</${tag}DoctoRelacionado\\s*>)`,
    'gi'
  );
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pagoRe.exec(clean)) !== null) {
    const pAttrs = pMatch[1] ?? '';
    const pCur = (attr(pAttrs, 'MonedaP') || headerCur).toUpperCase();
    const rawTcP = Number.parseFloat(attr(pAttrs, 'TipoCambioP'));
    const pTc = pCur === 'MXN' ? 1 : Number.isFinite(rawTcP) && rawTcP > 0 ? rawTcP : headerTc;
    drRe.lastIndex = 0;
    const body = pMatch[2] ?? '';
    let dMatch: RegExpExecArray | null;
    while ((dMatch = drRe.exec(body)) !== null) {
      const drAttrs = dMatch[1] ?? '';
      const uuid = attr(drAttrs, 'IdDocumento').trim().toUpperCase();
      if (!uuid) continue;
      const drCur = (attr(drAttrs, 'MonedaDR') || pCur).toUpperCase();
      const eqDr = Number.parseFloat(attr(drAttrs, 'EquivalenciaDR'));
      const factor =
        pCur !== drCur && Number.isFinite(eqDr) && eqDr > 0
          ? pTc / eqDr
          : drCur === 'MXN'
            ? 1
            : pTc;
      const entry = result.get(uuid) ?? { isrCents: 0, ivaCents: 0 };
      const retRe = new RegExp(`<${tag}RetencionDR\\b([^>]*)/?>`, 'gi');
      let rMatch: RegExpExecArray | null;
      while ((rMatch = retRe.exec(dMatch[2] ?? '')) !== null) {
        const rAttrs = rMatch[1] ?? '';
        const imp = attr(rAttrs, 'ImpuestoDR');
        const amount = Number.parseFloat(attr(rAttrs, 'ImporteDR')) || 0;
        if (amount <= 0) continue;
        const cents = Math.round(toCents(amount) * factor);
        if (imp === '001') entry.isrCents += cents;
        else if (imp === '002') entry.ivaCents += cents;
      }
      if (entry.isrCents > 0 || entry.ivaCents > 0) result.set(uuid, entry);
    }
  }
  return result;
}
