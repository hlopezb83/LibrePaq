import { strToU8, zipSync } from 'fflate';
import { isBeyondN2BalanzaAccount, type SatAnexo24XmlResult, type SatXmlType } from './sat-anexo24';
import type { Company } from './types';
export { type Anexo24XsdValidationResult, validateAnexo24XmlXsd } from './anexo24-xsd';

export interface BuildSatAnexo24ZipInput {
  company: Pick<Company, 'rfc'>;
  year: number;
  period: number;
  type: SatXmlType | string;
  xmlResult: SatAnexo24XmlResult;
  tipoEnvio?: 'N' | 'C';
}

export interface SatAnexo24ZipResult {
  zipFilename: string;
  xmlFilename: string;
  zipBytes: Uint8Array;
}

function resolveSatArchiveSuffix(
  type: SatXmlType | string,
  period: number,
  xmlResult: SatAnexo24XmlResult,
  tipoEnvio?: 'N' | 'C'
): { mesStr: string; suffix: 'CT' | 'PL' | 'BN' | 'BC' | 'XF' | 'XC' } {
  if (type === 'catalogo') {
    const mes = Math.max(1, Math.min(12, period));
    return { mesStr: String(mes).padStart(2, '0'), suffix: 'CT' };
  }
  if (type === 'polizas') {
    const mes = Math.max(1, Math.min(12, period));
    return { mesStr: String(mes).padStart(2, '0'), suffix: 'PL' };
  }
  if (type === 'auxiliar_folios' || type === 'xf' || /XF\.xml$/i.test(xmlResult.filename)) {
    const mes = Math.max(1, Math.min(12, period));
    return { mesStr: String(mes).padStart(2, '0'), suffix: 'XF' };
  }
  if (type === 'auxiliar_cuentas' || type === 'xc' || /XC\.xml$/i.test(xmlResult.filename)) {
    const mes = Math.max(1, Math.min(12, period));
    return { mesStr: String(mes).padStart(2, '0'), suffix: 'XC' };
  }
  const mes = Math.max(1, Math.min(13, period));
  const isComplementaria =
    tipoEnvio === 'C' || /BC\.xml$/i.test(xmlResult.filename) || xmlResult.xml.includes('TipoEnvio="C"');
  return { mesStr: String(mes).padStart(2, '0'), suffix: isComplementaria ? 'BC' : 'BN' };
}

/**
 * Empaqueta un XML Anexo 24 v1.3 en archivo .ZIP oficial SAT para Buzón Tributario.
 */
export function buildSatAnexo24Zip(input: BuildSatAnexo24ZipInput): SatAnexo24ZipResult {
  const { company, year, period, type, xmlResult, tipoEnvio } = input;
  const safeRfc = (company.rfc || '').trim().toUpperCase();
  const { mesStr, suffix } = resolveSatArchiveSuffix(type, period, xmlResult, tipoEnvio);
  const baseName = `${safeRfc}${year}${mesStr}${suffix}`;
  const zipFilename = `${baseName}.zip`;
  const xmlFilename = `${baseName}.xml`;
  const zipBytes = zipSync({ [xmlFilename]: strToU8(xmlResult.xml) }, { level: 6 });
  return { zipFilename, xmlFilename, zipBytes };
}

/**
 * Empaqueta Catálogo (CT.xml) y Balanza (BN.xml/BC.xml) del periodo en un solo .ZIP mensual.
 */
export function buildSatAnexo24CombinedMonthlyZip(input: {
  company: Pick<Company, 'rfc'>;
  year: number;
  period: number;
  ctXml: string;
  bnXml: string;
  tipoEnvio?: 'N' | 'C';
}): { zipFilename: string; ctFilename: string; bnFilename: string; zipBytes: Uint8Array } {
  const safeRfc = (input.company.rfc || '').trim().toUpperCase();
  const ctMesStr = String(Math.max(1, Math.min(12, input.period))).padStart(2, '0');
  const bnMesStr = String(Math.max(1, Math.min(13, input.period))).padStart(2, '0');
  const isComp = input.tipoEnvio === 'C' || input.bnXml.includes('TipoEnvio="C"');
  const bnSuffix = isComp ? 'BC' : 'BN';
  const ctFilename = `${safeRfc}${input.year}${ctMesStr}CT.xml`;
  const bnFilename = `${safeRfc}${input.year}${bnMesStr}${bnSuffix}.xml`;
  const zipFilename = `${safeRfc}${input.year}${bnMesStr}CT_${bnSuffix}.zip`;
  const zipBytes = zipSync(
    { [ctFilename]: strToU8(input.ctXml), [bnFilename]: strToU8(input.bnXml) },
    { level: 6 }
  );
  return { zipFilename, ctFilename, bnFilename, zipBytes };
}

/** Aplica filtros de Nivel N2 y Omitir $0.00 al XML de Balanza BN/BC para previsualización y descarga. */
export function filterBalanzaXmlClientSide(
  xml: string,
  options?: { balanzaLevel?: 'ALL' | 'N2'; omitZeroAccounts?: boolean }
): string {
  if (!xml || (!options?.omitZeroAccounts && options?.balanzaLevel !== 'N2')) return xml;
  const lines = xml.split('\n');
  const levelFiltered = lines.filter((line) => {
    if (!line.includes('<BCE:Ctas ')) return true;
    if (options?.balanzaLevel === 'N2') {
      const numCta = /NumCta="([^"]+)"/.exec(line)?.[1] ?? '';
      if (isBeyondN2BalanzaAccount(numCta)) return false;
    }
    return true;
  });

  if (!options?.omitZeroAccounts) return levelFiltered.join('\n');

  const retainedNonZero = new Set<string>();
  const isZeroLine = (line: string) => {
    const sIni = Number(/SaldoIni="([^"]+)"/.exec(line)?.[1] ?? '0');
    const debe = Number(/Debe="([^"]+)"/.exec(line)?.[1] ?? '0');
    const haber = Number(/Haber="([^"]+)"/.exec(line)?.[1] ?? '0');
    const sFin = Number(/SaldoFin="([^"]+)"/.exec(line)?.[1] ?? '0');
    return Math.abs(sIni) < 0.005 && Math.abs(debe) < 0.005 && Math.abs(haber) < 0.005 && Math.abs(sFin) < 0.005;
  };
  for (const line of levelFiltered) {
    if (!line.includes('<BCE:Ctas ') || isZeroLine(line)) continue;
    const numCta = /NumCta="([^"]+)"/.exec(line)?.[1] ?? '';
    if (!numCta) continue;
    retainedNonZero.add(numCta);
    const m3 = /^(\d{3})-\d{2}-\d{3}/.exec(numCta);
    if (m3?.[1]) retainedNonZero.add(`${m3[1]}-00-000`);
    const m2 = /^(\d{3}-\d{2})-\d{3}/.exec(numCta);
    if (m2?.[1]) retainedNonZero.add(`${m2[1]}-000`);
    const m4 = /^(\d{3}-\d{2}-\d{3})-.+/.exec(numCta);
    if (m4?.[1]) retainedNonZero.add(m4[1]);
  }

  return levelFiltered
    .filter((line) => {
      if (!line.includes('<BCE:Ctas ')) return true;
      const numCta = /NumCta="([^"]+)"/.exec(line)?.[1] ?? '';
      return retainedNonZero.has(numCta);
    })
    .join('\n');
}
