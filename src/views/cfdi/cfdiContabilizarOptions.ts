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


export function findRelatedCancelledPpdCfdis(
  cfdi: Pick<CfdiDocument, 'tipoComprobante' | 'uuidRelacionado' | 'relatedDocs'> | null | undefined,
  allCfdis: readonly CfdiDocument[]
): CfdiDocument[] {
  if (!cfdi || (cfdi.tipoComprobante !== 'E' && cfdi.tipoComprobante !== 'P')) return [];
  const uuids = new Set(
    [...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])]
      .map((u) => u.trim().toUpperCase())
      .filter(Boolean)
  );
  return uuids.size === 0
    ? []
    : allCfdis.filter((c) => uuids.has(c.uuid.trim().toUpperCase()) && c.statusSat === 'CANCELADO' && c.metodoPago === 'PPD');
}

export interface CreditNoteOverAppliedResult {
  exceeds: boolean;
  ncTotalMxn: number;
  saldoRefMxn: number | undefined;
}

/** Detecta si una NC (Tipo E) excede el saldo combinado de sus CFDIs relacionados. */
export function detectCreditNoteOverApplied(
  cfdi: Pick<CfdiDocument, 'tipoComprobante' | 'moneda' | 'tipoCambio' | 'total' | 'uuidRelacionado' | 'relatedDocs'> | null | undefined,
  allCfdis: readonly Pick<CfdiDocument, 'uuid' | 'moneda' | 'tipoCambio' | 'total' | 'tipoComprobante' | 'statusSat' | 'relatedDocs'>[]
): CreditNoteOverAppliedResult {
  if (!cfdi || cfdi.tipoComprobante !== 'E') return { exceeds: false, ncTotalMxn: 0, saldoRefMxn: undefined };
  const fx = cfdi.moneda && cfdi.moneda.toUpperCase() !== 'MXN' && cfdi.tipoCambio > 0 ? cfdi.tipoCambio : 1;
  const ncTotalMxn = Number((cfdi.total * fx).toFixed(2));
  const exceedsDr = (cfdi.relatedDocs ?? []).some(
    (dr) => dr.impSaldoAnt > 0 && ((dr.impPagado > 0 ? dr.impPagado : cfdi.total) > dr.impSaldoAnt + 0.01 || dr.impSaldoInsoluto < -0.01)
  );
  const relUuids = Array.from(
    new Set(
      [...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])]
        .map((u) => String(u ?? '').trim().toUpperCase())
        .filter(Boolean)
    )
  );
  const byUuid = new Map(allCfdis.map((c) => [c.uuid.trim().toUpperCase(), c]));
  let saldoRefMxn: number | undefined;
  if (relUuids.length > 0 && relUuids.every((u) => byUuid.has(u))) {
    const paidByUuid = new Map<string, number>();
    for (const c of allCfdis) {
      if (c.tipoComprobante !== 'P' || c.statusSat === 'CANCELADO') continue;
      for (const dr of c.relatedDocs ?? []) {
        const key = dr.idDocumento.trim().toUpperCase();
        if (!relUuids.includes(key)) continue;
        const pCur = (dr.pagoMoneda || c.moneda || 'MXN').toUpperCase();
        const pTc = dr.pagoTipoCambio && dr.pagoTipoCambio > 0 ? dr.pagoTipoCambio : pCur !== 'MXN' && c.tipoCambio > 0 ? c.tipoCambio : 1;
        const drCur = (dr.monedaDr || pCur).toUpperCase();
        const paidMxn = drCur === 'MXN' ? dr.impPagado : dr.equivalenciaDr && dr.equivalenciaDr > 0 && pCur !== drCur ? (dr.impPagado / dr.equivalenciaDr) * pTc : dr.impPagado * pTc;
        paidByUuid.set(key, (paidByUuid.get(key) ?? 0) + paidMxn);
      }
    }
    let sum = 0;
    for (const u of relUuids) {
      const rel = byUuid.get(u)!;
      const relFx = rel.moneda && rel.moneda.toUpperCase() !== 'MXN' && rel.tipoCambio > 0 ? rel.tipoCambio : 1;
      sum += Math.max(0, rel.total * relFx - (paidByUuid.get(u) ?? 0));
    }
    saldoRefMxn = Number(sum.toFixed(2));
  }
  const exceedsRef = saldoRefMxn !== undefined && saldoRefMxn > 0 && ncTotalMxn > saldoRefMxn + 0.01;
  return { exceeds: exceedsDr || exceedsRef, ncTotalMxn, saldoRefMxn };
}
