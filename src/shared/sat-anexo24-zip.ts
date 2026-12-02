import { XMLValidator } from 'fast-xml-parser';
import { strToU8, zipSync } from 'fflate';
import {
  isBeyondN2BalanzaAccount,
  type SatAnexo24XmlResult,
  type SatXmlType
} from './sat-anexo24';
import {
  hasEmptyAnexo24Body,
  isValidSatNumOrden,
  isValidSatNumTramite,
  type SatSolicitudTipo
} from './sat-anexo24-auxiliaries';
import { decodeXmlEntities } from './sat-anexo24-helpers';
import { SAT_GROUP_CODES } from './sat-constants';
import type { Company } from './types';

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

export interface Anexo24XsdValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

const INVALID_ROOT_COD_AGRUP = new Set(['100', '200', '300', '400', '500', '600', '700', '800', '900']);
const VALID_SAT_GROUP_CODES = new Set(SAT_GROUP_CODES.map((c) => c.code));

const XSD_SCHEMA_SPECS: Record<
  'catalogo' | 'balanza' | 'polizas' | 'auxiliar_folios' | 'auxiliar_cuentas',
  { rootTag: string; namespace: string; schemaFile: string }
> = {
  catalogo: {
    rootTag: 'catalogocuentas:Catalogo',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas',
    schemaFile: 'CatalogoCuentas_1_3.xsd'
  },
  balanza: {
    rootTag: 'BCE:Balanza',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion',
    schemaFile: 'BalanzaComprobacion_1_3.xsd'
  },
  polizas: {
    rootTag: 'PLZ:Polizas',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/PolizasPeriodo',
    schemaFile: 'PolizasPeriodo_1_3.xsd'
  },
  auxiliar_folios: {
    rootTag: 'RepAux:RepAuxFol',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarFolios',
    schemaFile: 'AuxiliarFolios_1_3.xsd'
  },
  auxiliar_cuentas: {
    rootTag: 'AuxiliarCtas:AuxiliarCtas',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarCtas',
    schemaFile: 'AuxiliarCtas_1_3.xsd'
  }
};

function resolveXsdSpecKey(type: SatXmlType | string) {
  if (type === 'xf') return 'auxiliar_folios';
  if (type === 'xc') return 'auxiliar_cuentas';
  if (type in XSD_SCHEMA_SPECS) return type as keyof typeof XSD_SCHEMA_SPECS;
  return 'balanza';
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

/** Pre-validador XSD real de Anexo 24 v1.3 para CT, BN/BC, PL, XF y XC. */
export function validateAnexo24XmlXsd(
  satXmlType: SatXmlType | string,
  xml: string,
  options?: {
    tipoEnvio?: 'N' | 'C';
    fechaModBal?: string;
    tipoSolicitud?: SatSolicitudTipo;
    numOrden?: string;
    numTramite?: string;
  }
): Anexo24XsdValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!xml.trim()) return { isValid: false, errors: ['XML vacío.'], warnings };

  const xmlCheck = XMLValidator.validate(xml);
  if (xmlCheck !== true) {
    errors.push(`XML mal formado (línea ${xmlCheck.err.line}): ${xmlCheck.err.msg}`);
    return { isValid: false, errors, warnings };
  }

  const spec = XSD_SCHEMA_SPECS[resolveXsdSpecKey(satXmlType)];
  if (!new RegExp(`<${spec.rootTag}\\b`).test(xml)) {
    errors.push(`Nodo raíz inválido; se esperaba <${spec.rootTag}>.`);
  }
  const hasXmlns = /\bxmlns:[A-Za-z_][\w-]*="/.test(xml);
  if (hasXmlns && !xml.includes(spec.namespace)) {
    errors.push(`Namespace inválido; se esperaba ${spec.namespace}.`);
  }
  if (xml.includes('xsi:schemaLocation=') && !xml.includes(spec.schemaFile)) {
    errors.push(`Atributo schemaLocation inválido; se esperaba ${spec.schemaFile}.`);
  }

  if (!xml.includes('Version="1.3"')) errors.push('Falta atributo obligatorio Version="1.3".');
  const anioMatch = /\bAnio="(\d{4})"/.exec(xml);
  const anio = Number(anioMatch?.[1] ?? '0');
  if (anio < 2000 || anio > 2100) {
    errors.push('Atributo Anio inválido o ausente en el nodo raíz.');
  }
  const rfcMatch = /\bRFC="([^"]*)"/.exec(xml);
  const decodedRfc = rfcMatch?.[1] ? decodeXmlEntities(rfcMatch[1]).trim() : '';
  if (!decodedRfc || !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/i.test(decodedRfc)) {
    errors.push('Atributo RFC inválido o ausente en el nodo raíz.');
  }
  const mesMatch = /\bMes="(\d{2})"/.exec(xml);
  const mes = Number(mesMatch?.[1] ?? '0');
  if (satXmlType === 'balanza') {
    if (mes < 1 || mes > 13) errors.push('Mes inválido en Balanza (permitido 01..13).');
  } else if (mes < 1 || mes > 12) {
    errors.push('Mes inválido en CT/PL/XF/XC (XSD v1.3 solo permite 01..12).');
  }

  if (hasEmptyAnexo24Body(satXmlType, xml)) {
    errors.push('Archivo XML sin nodos de detalle requeridos por el XSD SAT 1.3.');
  }

  if (satXmlType === 'catalogo') {
    const codMatches = xml.matchAll(/<catalogocuentas:Ctas[^>]*CodAgrup="([^"]*)"/g);
    let missingReported = false;
    let invalidReported = false;
    for (const m of codMatches) {
      const cod = (m[1] ?? '').trim();
      if (!cod && !missingReported) {
        missingReported = true;
        errors.push('Existen cuentas en CT.xml sin Código Agrupador SAT (CodAgrup vacío); asigna el código agrupador oficial.');
      } else if (cod && (INVALID_ROOT_COD_AGRUP.has(cod) || !VALID_SAT_GROUP_CODES.has(cod)) && !invalidReported) {
        invalidReported = true;
        errors.push(`Código agrupador inválido "${cod}" en CT.xml (usa subcuentas oficiales SAT).`);
      }
      if (missingReported && invalidReported) break;
    }
  }

  if (satXmlType === 'balanza') {
    const isComp = options?.tipoEnvio === 'C' || xml.includes('TipoEnvio="C"');
    const fechaModMatch = /\bFechaModBal="(\d{4}-\d{2}-\d{2})"/.exec(xml);
    if (isComp && (!fechaModMatch || (options?.fechaModBal !== undefined && !options.fechaModBal.trim()))) {
      errors.push('Envío Complementario (C) exige FechaModBal="AAAA-MM-DD".');
    }
    if (mes === 13) {
      const ctas = xml.matchAll(/<BCE:Ctas\s+NumCta="([^"]+)"[^>]*SaldoFin="([^"]+)"/g);
      const openResults: string[] = [];
      for (const m of ctas) {
        const numCta = m[1] ?? '';
        const saldoFin = Number(m[2] ?? '0');
        if (/^(?:[4-7]\d{2}|801)/.test(numCta) && Math.abs(saldoFin) >= 0.01) {
          openResults.push(`${numCta} ($${saldoFin.toFixed(2)})`);
        }
      }
      if (openResults.length > 0) {
        errors.push(
          `Mes 13 tiene ${openResults.length} cuenta(s) de resultados abiertas (${openResults.slice(0, 3).join(', ')}); ejecuta la Póliza de Cierre Anual.`
        );
      }
    }
  }

  if (satXmlType === 'polizas' || satXmlType === 'auxiliar_folios' || satXmlType === 'auxiliar_cuentas') {
    const solType = options?.tipoSolicitud ?? ((/\bTipoSolicitud="(AF|FC|DE|CO)"/.exec(xml)?.[1] as SatSolicitudTipo) || 'AF');
    if (solType === 'AF' || solType === 'FC') {
      const numOrden = (options?.numOrden ?? /\bNumOrden="([^"]+)"/.exec(xml)?.[1] ?? '').trim();
      if (!numOrden) errors.push(`Captura NumOrden requerido para TipoSolicitud="${solType}".`);
      else if (!isValidSatNumOrden(numOrden)) errors.push('Formato de NumOrden inválido (ej. ABC1234567/01).');
    } else {
      const numTramite = (options?.numTramite ?? /\bNumTramite="([^"]+)"/.exec(xml)?.[1] ?? '').trim();
      if (!numTramite) errors.push(`Captura NumTramite requerido para TipoSolicitud="${solType}".`);
      else if (!isValidSatNumTramite(numTramite)) errors.push('Formato de NumTramite inválido (ej. DE202600000001).');
    }
  }

  if (satXmlType === 'polizas') {
    if (/\bRFC="XAXX010101000"/.test(xml)) {
      warnings.push('Se detectó RFC genérico XAXX010101000; confirma que corresponda a público en general o asigna el RFC del tercero.');
    }
    const rootAnio = /\bAnio="(\d{4})"/.exec(xml)?.[1];
    const rootMes = mesMatch?.[1];
    const polMatches = xml.matchAll(/<PLZ:Poliza\s+NumUnIdenPol="([^"]+)"[^>]*Fecha="(\d{4}-\d{2}-\d{2})"[\s\S]*?<\/PLZ:Poliza>/g);
    let dateErrorReported = false;
    for (const pm of polMatches) {
      const polFecha = pm[2] ?? '';
      if (!dateErrorReported && rootAnio && rootMes && !polFecha.startsWith(`${rootAnio}-${rootMes}-`)) {
        dateErrorReported = true;
        errors.push(`Póliza ${pm[1]} tiene Fecha="${polFecha}" fuera del periodo ${rootAnio}-${rootMes} en PL.xml.`);
      }
      let debeSum = 0;
      let haberSum = 0;
      for (const tx of pm[0].matchAll(/Debe="([^"]+)"\s+Haber="([^"]+)"/g)) {
        debeSum += Number(tx[1] ?? 0);
        haberSum += Number(tx[2] ?? 0);
      }
      if (Math.abs(debeSum - haberSum) >= 0.02) {
        errors.push(`Póliza ${pm[1]} descuadrada en PL.xml (Debe ${debeSum.toFixed(2)} != Haber ${haberSum.toFixed(2)}).`);
        break;
      }
    }
  }

  return { isValid: errors.length === 0, errors, warnings };
}
