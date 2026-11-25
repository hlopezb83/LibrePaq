import { checkRfc69BStatus } from '../sat-69b';
import { normalizeSat69BSituacion } from '../sat-69b-precedence';
import type { CfdiDocument, Efos69BStatus } from '../types';

export type Efos69BSeverity = 'PRESUNTO' | 'DEFINITIVO';

export interface Cfdi69BBlockResult {
  isBlocked: boolean;
  rfc: string;
  severity: Efos69BSeverity | null;
  situacion?: string;
  reason?: string;
}

export interface Cfdi69BBlockOptions {
  /** Confirmación explícita del contador: solo levanta el bloqueo de PRESUNTO, nunca de DEFINITIVO. */
  allowEfos69B?: boolean;
}

type Signal = Efos69BSeverity | 'LIFTED' | null;

function toSignal(raw: unknown): Signal {
  const sit = normalizeSat69BSituacion(raw);
  if (sit === 'DEFINITIVO') return 'DEFINITIVO';
  if (sit === 'PRESUNTO') return 'PRESUNTO';
  if (sit === 'DESVIRTUADO' || sit === 'FAVORABLE') return 'LIFTED';
  return null;
}

function cfdiValidationSignal(raw: unknown): Signal {
  const val = String(raw ?? '').trim().toUpperCase();
  if (!val) return null;
  const explicit = toSignal(val);
  if (explicit) return explicit;
  // Código SAT "100" = presunto o definitivo sin detalle: se trata como PRESUNTO.
  return val.startsWith('100') ? 'PRESUNTO' : null;
}

function resolveSignal(padron: Signal, others: readonly Signal[]): Signal {
  // El padrón oficial es autoritativo cuando es conclusivo (DEFINITIVO o levantado).
  if (padron === 'DEFINITIVO' || padron === 'LIFTED') return padron;
  const all = [padron, ...others].filter((s): s is Exclude<Signal, null> => s !== null);
  if (all.includes('DEFINITIVO')) return 'DEFINITIVO';
  if (all.includes('LIFTED')) return 'LIFTED';
  if (all.includes('PRESUNTO')) return 'PRESUNTO';
  return null;
}

/**
 * Evalúa si un CFDI debe bloquearse por Art. 69-B CFF.
 * - `EMITIDO` nunca se bloquea (el EFOS sería el cliente, no el proveedor deducible).
 * - Precedencia conclusiva: DEFINITIVO / DESVIRTUADO / FAVORABLE prevalecen sobre PRESUNTO.
 * - DEFINITIVO siempre bloquea; PRESUNTO bloquea salvo `allowEfos69B: true`.
 */
export function checkCfdi69BBlock(
  cfdi: Pick<CfdiDocument, 'direction' | 'emisorRfc' | 'receptorRfc' | 'validacionEfos'>,
  thirdPartyEstatus69B?: Efos69BStatus | string | null,
  db69BSituacion?: string | null,
  options?: Cfdi69BBlockOptions
): Cfdi69BBlockResult {
  const isEmitido = cfdi.direction === 'EMITIDO';
  const rfc = String((isEmitido ? cfdi.receptorRfc : cfdi.emisorRfc) ?? '')
    .trim()
    .toUpperCase();
  if (isEmitido) return { isBlocked: false, rfc, severity: null };

  const staticCheck = checkRfc69BStatus(rfc);
  const padron =
    toSignal(db69BSituacion) ??
    (staticCheck.record ? toSignal(staticCheck.record.situacion) : null);
  const signal = resolveSignal(padron, [
    cfdiValidationSignal(cfdi.validacionEfos),
    toSignal(thirdPartyEstatus69B)
  ]);

  if (signal !== 'DEFINITIVO' && signal !== 'PRESUNTO') {
    return { isBlocked: false, rfc, severity: null };
  }
  if (signal === 'DEFINITIVO') {
    return {
      isBlocked: true,
      rfc,
      severity: 'DEFINITIVO',
      situacion: 'DEFINITIVO',
      reason: `EFOS_69B_BLOCKED: El RFC ${rfc} es EFOS DEFINITIVO (Art. 69-B CFF); no se puede contabilizar ni deducir.`
    };
  }
  if (options?.allowEfos69B === true) {
    return { isBlocked: false, rfc, severity: 'PRESUNTO', situacion: 'PRESUNTO' };
  }
  return {
    isBlocked: true,
    rfc,
    severity: 'PRESUNTO',
    situacion: 'PRESUNTO',
    reason: `EFOS_69B_BLOCKED: El RFC ${rfc} figura como EFOS PRESUNTO (Art. 69-B CFF). Requiere confirmación explícita (allowEfos69B) para contabilizar.`
  };
}
