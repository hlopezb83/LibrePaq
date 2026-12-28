import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { isZeroNetCfdi } from '../../shared/engine/auto-poliza-helpers';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { CfdiDocument } from '../../shared/types';

export const CFDI_BATCH_GROUPING_LABELS: Record<BatchPolizaGroupingMode, string> = {
  PER_CFDI: '1 póliza por CFDI',
  BY_DAY: 'Concentrada por día',
  BY_RFC: 'Concentrada por RFC',
  BY_NOMINA: 'Concentrada nómina'
};

export type CfdiSortField = 'fecha' | 'total';
export type CfdiSortDir = 'asc' | 'desc';

export function formatSerieFolio(serie?: string | null, folio?: string | null): string {
  return [serie, folio].filter(Boolean).join('-') || 'S/F';
}

export function sortCfdis(
  cfdis: readonly CfdiDocument[],
  sortField: CfdiSortField | null,
  sortDir: CfdiSortDir
): CfdiDocument[] {
  if (!sortField) return [...cfdis];
  const copy = [...cfdis];
  copy.sort((a, b) => {
    const cmp = sortField === 'fecha' ? a.fecha.localeCompare(b.fecha) : a.total - b.total;
    return sortDir === 'asc' ? cmp : -cmp;
  });
  return copy;
}

type CfdiParaContabilizar = Pick<CfdiDocument,
  'statusSat' | 'tipoComprobante' | 'tipoCambioInvalido' | 'direction' | 'total' | 'subtotal' | 'descuento' |
  'ivaTrasladado' | 'repSustituto'>;

export function folioSustituto(rep: NonNullable<CfdiDocument['repSustituto']>) {
  return rep.folio.trim() || rep.uuid;
}

export function isCfdiNonContabilizable(cfdi: CfdiParaContabilizar): boolean {
  return (
    Boolean(cfdi.repSustituto) ||
    cfdi.statusSat === 'CANCELADO' ||
    cfdi.tipoComprobante === 'T' ||
    cfdi.tipoCambioInvalido === true ||
    (cfdi.tipoComprobante === 'N' && cfdi.direction === 'RECIBIDO') ||
    isZeroNetCfdi(cfdi)
  );
}

export function getCfdiContabilizarDisabledReason(
  cfdi: CfdiParaContabilizar,
  locks: { isReadOnlyClient?: boolean; isPeriodLocked?: boolean; isWriteBlocked?: boolean }
): string | undefined {
  if (cfdi.repSustituto) {
    if (!cfdi.repSustituto.uuid) {
      return 'Hay varios REP que sustituyen este comprobante. Revisa sus XML y las pólizas vinculadas antes de continuar.';
    }
    return `El REP ${folioSustituto(cfdi.repSustituto)} sustituye este comprobante. Se omite el original para evitar duplicar el cobro.`;
  }
  if (locks.isReadOnlyClient) {
    return 'Modo solo lectura: no se pueden generar pólizas.';
  }
  if (locks.isPeriodLocked) {
    return 'Periodo bloqueado ante el SAT. No se pueden generar pólizas.';
  }
  if (locks.isWriteBlocked) {
    return 'Periodo bloqueado o modo solo lectura';
  }
  if (cfdi.statusSat === 'CANCELADO') {
    return 'CFDI cancelado ante el SAT — no deducible ni contabilizable';
  }
  if (cfdi.tipoComprobante === 'T') {
    return 'CFDI de Traslado (T) — sin efectos contables de ingreso/gasto';
  }
  if (cfdi.tipoCambioInvalido === true) {
    return 'CFDI con tipo de cambio inválido — corrige o reimporta el XML antes de contabilizar';
  }
  if (cfdi.tipoComprobante === 'N' && cfdi.direction === 'RECIBIDO') {
    return 'Nómina recibida (N) — comprobante de empleado no contabilizable como gasto directo';
  }
  if (isZeroNetCfdi(cfdi)) {
    return 'CFDI con importe neto $0.00 (ej. Subtotal $0.01 − Descuento $0.01) — no genera póliza contable';
  }
  return undefined;
}

/** Traduce códigos internos como EFOS_69B_BLOCKED a lenguaje claro para contadores. */
export function formatCfdiBatchError(rawError: string, fallback = 'No se pudo procesar el comprobante.'): string {
  const trimmed = String(rawError || '').trim();
  if (!trimmed) return fallback;

  if (/EFOS_69B_BLOCKED/i.test(trimmed)) {
    const cleaned = trimmed
      .replace(/EFOS_69B_BLOCKED\s*:\s*/gi, '')
      .replace(/Requiere confirmaci[oó]n expl[ií]cita\s*\(allowEfos69B\)\s*para contabilizar\.?/gi, 'Requiere confirmación individual del Art. 69-B CFF para contabilizar.')
      .trim();
    return cleaned || 'Contraparte bloqueada en Lista 69-B SAT (EFOS). Revisa el RFC antes de contabilizar.';
  }

  return toFriendlyErrorMessage(trimmed, fallback);
}

export function formatCfdiFriendlyError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (raw && /EFOS_69B_BLOCKED/i.test(raw)) {
    return formatCfdiBatchError(raw, fallback);
  }
  return toFriendlyErrorMessage(err, fallback);
}

export function getCfdiTipoLabel(tipo: CfdiDocument['tipoComprobante']): string {
  if (tipo === 'I') return 'I - Ingreso (Factura Comercial)';
  if (tipo === 'E') return 'E - Egreso (Nota de Crédito)';
  if (tipo === 'P') return 'P - Recepción de Pagos (REP 2.0)';
  if (tipo === 'N') return 'N - Nómina Digital';
  return 'T - Traslado';
}

export function buildCfdiSatVerifUrl(params: {
  uuid: string;
  emisorRfc: string;
  receptorRfc: string;
  tipoComprobante: CfdiDocument['tipoComprobante'];
  total: number;
  sello?: string | null;
}): string {
  const satParams = new URLSearchParams({
    id: params.uuid,
    re: params.emisorRfc,
    rr: params.receptorRfc,
    tt: params.tipoComprobante === 'P' ? '0' : String(params.total)
  });
  const selloSuffix = params.sello ? params.sello.slice(-8) : '';
  if (selloSuffix) satParams.set('fe', selloSuffix);
  return `https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?${satParams.toString()}`;
}
