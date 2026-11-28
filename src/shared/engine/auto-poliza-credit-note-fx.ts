import type { Account, CfdiDocument } from '../types';
import { resolveFiscalAccount } from './auto-poliza-account-resolver';
import { makeDraft } from './auto-poliza-rep-helpers';
import type { AutoPolizaMovementDraft, AutoPolizaOverrides } from './auto-poliza-types';
import { toCents } from './invariants-and-math';

/**
 * Ronda 16 (P1-03): tipo de cambio histórico del CFDI original para una Nota de Crédito en divisa
 * extranjera (USD...). `undefined` cuando la NC es MXN o no se conoce el TC histórico.
 */
export function resolveCreditNoteHistoricTc(
  cfdi: Pick<CfdiDocument, 'tipoComprobante' | 'moneda' | 'uuidRelacionado'>,
  overrides?: AutoPolizaOverrides
): number | undefined {
  if (cfdi.tipoComprobante !== 'E') return undefined;
  if ((cfdi.moneda || 'MXN').toUpperCase() === 'MXN') return undefined;
  const key = (cfdi.uuidRelacionado || '').trim().toUpperCase();
  const tc =
    (key ? overrides?.relatedDocsMetaByUuid?.[key]?.tipoCambio : undefined) ??
    (key ? overrides?.relatedOriginalTipoCambioByUuid?.[key] : undefined) ??
    overrides?.relatedOriginalTipoCambio;
  return tc && tc > 0 ? tc : undefined;
}

/** Importe de una partida (contrapartida o impuestos pendientes) valuado al TC histórico del CFDI original. */
export function creditNoteHistoricBridgeCents(
  amount: number,
  historicTc: number | undefined,
  fallbackCents: number
): number {
  return historicTc && amount > 0 ? Math.round(toCents(amount) * historicTc) : fallbackCents;
}

/** Importe de la contrapartida (Clientes/Proveedores) valuado al TC histórico del CFDI original. */
export function creditNoteHistoricCounterCents(
  cfdi: Pick<CfdiDocument, 'total'>,
  historicTc: number | undefined,
  fallbackCents: number
): number {
  return creditNoteHistoricBridgeCents(cfdi.total, historicTc, fallbackCents);
}

/** Cierra la diferencia cambiaria resultante contra 702 (utilidad) / 701 (pérdida). */
export function appendCreditNoteFxDifference(
  movements: AutoPolizaMovementDraft[],
  accounts: readonly Account[],
  ref: string
): void {
  const cargo = movements.reduce((s, m) => s + toCents(m.cargo), 0);
  const abono = movements.reduce((s, m) => s + toCents(m.abono), 0);
  const diff = cargo - abono;
  if (diff === 0) return;
  if (diff > 0) {
    movements.push(
      makeDraft(resolveFiscalAccount(accounts, 'UTILIDAD_CAMBIARIA'), ref, 0, diff, `Utilidad cambiaria Nota de Crédito ${ref}`)
    );
  } else {
    movements.push(
      makeDraft(resolveFiscalAccount(accounts, 'PERDIDA_CAMBIARIA'), ref, -diff, 0, `Pérdida cambiaria Nota de Crédito ${ref}`)
    );
  }
}

/** `true` si el id/código referenciado corresponde a una cuenta de Caja/Bancos (101/102). */
export function isCashOrBankAccountRef(accounts: readonly Account[], ref?: string): boolean {
  const key = (ref || '').trim();
  if (!key) return false;
  const acc = accounts.find((a) => a.id === key || a.code === key);
  const code = acc?.code ?? key;
  return /^(101|102)/.test(code);
}
