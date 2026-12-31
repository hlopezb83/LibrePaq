import { escapeXmlAttr } from './xml-utils';

export type SatSolicitudTipo = 'AF' | 'FC' | 'DE' | 'CO';

export const SAT_NUM_ORDEN_REGEX = /^[A-Z]{3}[0-6]\d{6}\/\d{2}$/;

export const SAT_NUM_TRAMITE_REGEX = /^[A-Z]{2}\d{12}$/;

export function isValidSatNumOrden(value: string): boolean {
  return SAT_NUM_ORDEN_REGEX.test(value.trim().toUpperCase());
}

export function isValidSatNumTramite(value: string): boolean {
  return SAT_NUM_TRAMITE_REGEX.test(value.trim().toUpperCase());
}

export function truncXml(value: string | null | undefined, maxChars: number): string {
  const clean = (value ?? '').trim();
  const sliced = clean.length > maxChars ? clean.slice(0, maxChars) : clean;
  return escapeXmlAttr(sliced);
}

/** Construye los atributos TipoSolicitud + NumOrden / NumTramite exigidos por el XSD v1.3 (sin inyectar valores ficticios). */
export function buildAnexo24SolicitudAttrs(options?: {
  tipoSolicitud?: SatSolicitudTipo;
  numOrden?: string;
  numTramite?: string;
}): { tipoSolicitud: SatSolicitudTipo; reqSolicitudAttr: string; missingRequiredAttr: boolean } {
  const tipoSolicitud: SatSolicitudTipo = options?.tipoSolicitud || 'AF';
  if (tipoSolicitud === 'AF' || tipoSolicitud === 'FC') {
    const captured = options?.numOrden?.trim().toUpperCase();
    if (!captured) {
      return { tipoSolicitud, reqSolicitudAttr: '', missingRequiredAttr: true };
    }
    const numOrden = truncXml(captured, 13);
    return { tipoSolicitud, reqSolicitudAttr: ` NumOrden="${numOrden}"`, missingRequiredAttr: false };
  }
  const captured = options?.numTramite?.trim().toUpperCase();
  if (!captured) {
    return { tipoSolicitud, reqSolicitudAttr: '', missingRequiredAttr: true };
  }
  const numTramite = truncXml(captured, 14);
  return { tipoSolicitud, reqSolicitudAttr: ` NumTramite="${numTramite}"`, missingRequiredAttr: false };
}

export function assertSolicitudAttrsIfStrict(
  attrs: { tipoSolicitud: SatSolicitudTipo; missingRequiredAttr: boolean },
  strict?: boolean
): void {
  if (!strict || !attrs.missingRequiredAttr) return;
  if (attrs.tipoSolicitud === 'AF' || attrs.tipoSolicitud === 'FC') {
    throw new Error(
      `Para TipoSolicitud="${attrs.tipoSolicitud}" el SAT Anexo 24 exige capturar NumOrden válido.`
    );
  }
  throw new Error(
    `Para TipoSolicitud="${attrs.tipoSolicitud}" el SAT Anexo 24 exige capturar NumTramite válido.`
  );
}
