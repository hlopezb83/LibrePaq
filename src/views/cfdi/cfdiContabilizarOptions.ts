import type { CfdiDocument } from '../../shared/types';

/**
 * Helpers puros de la UI "Contabilizar CFDI": decisión 69-B (allowEfos69B) y reglas de
 * contra-cuenta / % deducible para Notas de Crédito (Tipo E) sobre CFDI relacionados.
 */

export type EfosLevel = 'NONE' | 'PRESUNTO' | 'DEFINITIVO';

export interface EfosSignals {
  /** Estatus del RFC en lista 69-B local (`checkRfc69BStatus(...).status`). */
  rfcStatus?: string | null;
  /** `estatus69B` del tercero (padrón). */
  tp69B?: string | null;
  /** `validacionEfos` del CFDI (SAT). */
  validacionEfos?: string | null;
}

/** Nivel 69-B efectivo. DEFINITIVO siempre domina sobre PRESUNTO. */
export function resolveEfosLevel({ rfcStatus, tp69B, validacionEfos }: EfosSignals): EfosLevel {
  const val = String(validacionEfos ?? '').trim().toUpperCase();
  const rfc = String(rfcStatus ?? '').trim().toUpperCase();
  const tp = String(tp69B ?? '').trim().toUpperCase();
  if (
    rfc === 'DEFINITIVO_EFOS' ||
    tp === 'DEFINITIVO_EFOS' ||
    val.startsWith('100') ||
    val.includes('DEFINITIV')
  ) {
    return 'DEFINITIVO';
  }
  if (rfc === 'PRESUNTO_EFOS' || tp === 'PRESUNTO_EFOS' || val.includes('PRESUNT')) {
    return 'PRESUNTO';
  }
  return 'NONE';
}

/** Solo un CFDI RECIBIDO con EFOS PRESUNTO puede confirmarse explícitamente. */
export function canOverrideEfos69B(
  cfdi: Pick<CfdiDocument, 'direction'> | null | undefined,
  level: EfosLevel
): boolean {
  return Boolean(cfdi) && cfdi?.direction === 'RECIBIDO' && level === 'PRESUNTO';
}

/** `true` únicamente con confirmación explícita + RECIBIDO + PRESUNTO (nunca DEFINITIVO/EMITIDO). */
export function resolveAllowEfos69B(
  cfdi: Pick<CfdiDocument, 'direction'> | null | undefined,
  level: EfosLevel,
  userConfirmed: boolean
): boolean {
  return userConfirmed === true && canOverrideEfos69B(cfdi, level);
}

/** Sanea el flag antes de enviarlo a la API (última barrera): solo RECIBIDO. */
export function sanitizeAllowEfos69B(
  direction: CfdiDocument['direction'] | undefined,
  allow: boolean | undefined
): boolean {
  return allow === true && direction === 'RECIBIDO';
}

/** 101-* (caja) o 102-* (bancos). */
export function isCashOrBankAccountCode(code: string | null | undefined): boolean {
  return /^10[12](?!\d)/.test(String(code ?? '').trim());
}

/** NC (Tipo E) cuyo CFDI relacionado es PPD: la contra-cuenta es CxC/CxP, nunca caja/bancos. */
export function isCreditNoteOnPpd(
  cfdi: Pick<CfdiDocument, 'tipoComprobante'> | null | undefined,
  relatedIsPpd: boolean | undefined
): boolean {
  return cfdi?.tipoComprobante === 'E' && relatedIsPpd === true;
}

/** Devuelve la contra-cuenta a enviar; `undefined` si no debe propagarse (NC sobre PPD con 101/102). */
export function sanitizeCounterAccountCode(
  cfdi: Pick<CfdiDocument, 'tipoComprobante'> | null | undefined,
  relatedIsPpd: boolean | undefined,
  code: string | null | undefined
): string | undefined {
  const clean = String(code ?? '').trim();
  if (!clean) return undefined;
  if (isCreditNoteOnPpd(cfdi, relatedIsPpd) && isCashOrBankAccountCode(clean)) return undefined;
  return clean;
}

/** Cuentas ofrecidas como contra-cuenta (excluye 101/102 para NC sobre PPD). */
export function filterCounterAccounts<T extends { code: string }>(
  cfdi: Pick<CfdiDocument, 'tipoComprobante'> | null | undefined,
  relatedIsPpd: boolean | undefined,
  accounts: readonly T[]
): T[] {
  if (!isCreditNoteOnPpd(cfdi, relatedIsPpd)) return [...accounts];
  return accounts.filter((a) => !isCashOrBankAccountCode(a.code));
}

/**
 * % deducible heredado del/los CFDI relacionados (NC Tipo E): único valor común entre los
 * `relatedDocsMetaByUuid`; `undefined` si no hay datos o difieren.
 */
export function resolveRelatedDeductiblePct(
  meta: Readonly<Record<string, { deductiblePct?: number }>> | undefined
): number | undefined {
  if (!meta) return undefined;
  const values = Object.values(meta)
    .map((m) => m.deductiblePct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (values.length === 0 || values.length !== Object.keys(meta).length) return undefined;
  const first = values[0];
  return values.every((v) => v === first) ? first : undefined;
}

/** Etiquetas de los selectores de cuenta del modal Contabilizar. */
export function resolveContabilizarLabels(
  cfdi: Pick<CfdiDocument, 'tipoComprobante' | 'direction' | 'metodoPago'> | null
): { opLabel: string; counterLabel: string } {
  if (!cfdi) return { opLabel: 'Cuenta de Operación', counterLabel: 'Contracuenta' };
  const emitido = cfdi.direction === 'EMITIDO';
  const opLabel =
    cfdi.tipoComprobante === 'P'
      ? emitido
        ? 'Cuenta de Cliente que se Liquida (Abono)'
        : 'Cuenta de Proveedor que se Liquida (Cargo)'
      : emitido
        ? 'Cuenta de Ingresos (Abono Subtotal)'
        : 'Cuenta de Costo o Gasto (Cargo Subtotal)';
  const counterLabel =
    cfdi.tipoComprobante === 'P' || cfdi.metodoPago === 'PUE'
      ? 'Cuenta Bancaria de Flujo'
      : emitido
        ? 'Cuenta de Cliente (PPD Crédito)'
        : 'Cuenta de Proveedor (PPD Crédito)';
  return { opLabel, counterLabel };
}

/** 	rue si algún CFDI relacionado (uuidRelacionado / relatedDocs) de la cartera es PPD. */
export function detectRelatedIsPpd(
  cfdi: Pick<CfdiDocument, 'uuidRelacionado' | 'relatedDocs'>,
  allCfdis: ReadonlyArray<Pick<CfdiDocument, 'uuid' | 'metodoPago'>>
): boolean {
  const uuids = new Set(
    [...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])]
      .map((u) => u.trim().toUpperCase())
      .filter(Boolean)
  );
  if (uuids.size === 0) return false;
  return allCfdis.some((c) => uuids.has(c.uuid.trim().toUpperCase()) && c.metodoPago === 'PPD');
}
