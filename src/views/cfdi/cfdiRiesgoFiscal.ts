import { checkCfdi69BBlock } from '../../shared/engine/efos-69b-block';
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

/** Nivel 69-B efectivo delegado a `checkCfdi69BBlock` (fuente única de verdad). */
export function resolveEfosLevel({ rfcStatus, tp69B, validacionEfos }: EfosSignals): EfosLevel {
  const res = checkCfdi69BBlock(
    { direction: 'RECIBIDO', emisorRfc: '', receptorRfc: '', validacionEfos },
    tp69B,
    rfcStatus
  );
  return res.severity ?? 'NONE';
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
