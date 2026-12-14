import { XMLValidator } from 'fast-xml-parser';
import { type SatXmlType } from './sat-anexo24';
import { hasEmptyAnexo24Body, isValidSatNumOrden, isValidSatNumTramite, type SatSolicitudTipo } from './sat-anexo24-auxiliaries';
import { decodeXmlEntities } from './sat-anexo24-helpers';
import { SAT_GROUP_CODES } from './sat-constants';
import { XSD_SCHEMA_SPECS, resolveXsdSpecKey } from './anexo24-esquemas';

export interface Anexo24XsdValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

const INVALID_ROOT_COD_AGRUP = new Set(['100', '200', '300', '400', '500', '600', '700', '800', '900']);

const VALID_SAT_GROUP_CODES = new Set(SAT_GROUP_CODES.map((c) => c.code));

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
