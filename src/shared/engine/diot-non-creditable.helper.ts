import type { Art5IvaClassification } from './cash-basis-fiscal.engine';
import { applyIvaCreditability } from './diot-pago-amounts';

/**
 * Las 4 causas SAT 2025/2026 de IVA no acreditable en su orden posicional exacto:
 * [prorrata, noRequisitos, exento, noObjeto].
 */
export interface DiotNonCreditableCauses {
  prorrata: number;
  noRequisitos: number;
  exento: number;
  noObjeto: number;
}

export interface DiotIvaCreditabilityBreakdown extends DiotNonCreditableCauses {
  acreditable: number;
}

/**
 * Separa el IVA pagado en porción acreditable y las 4 causas no acreditables
 * (prorrata Art. 5-B, no cumple requisitos/deducibilidad, actos exentos Art. 5-V, actos no objeto).
 */
export function computeNonCreditableCauses(
  rawIva: number,
  dedPct: number,
  prorationFactor: number,
  art5Classification: Art5IvaClassification,
  isNoObjeto = false
): DiotIvaCreditabilityBreakdown {
  if (rawIva <= 0) {
    return { acreditable: 0, prorrata: 0, noRequisitos: 0, exento: 0, noObjeto: 0 };
  }
  const afterDed = rawIva * (dedPct / 100);
  const noRequisitos = Math.max(0, rawIva - afterDed);

  if (isNoObjeto) {
    return { acreditable: 0, prorrata: 0, noRequisitos, exento: 0, noObjeto: afterDed };
  }
  if (art5Classification === 'EXENTO') {
    return { acreditable: 0, prorrata: 0, noRequisitos, exento: afterDed, noObjeto: 0 };
  }

  const effProration = art5Classification === 'GRAVADO' ? 1 : prorationFactor;
  const cred = applyIvaCreditability(rawIva, dedPct, effProration);
  return {
    acreditable: cred.acreditable,
    prorrata: cred.prorrata,
    noRequisitos: cred.noDed,
    exento: 0,
    noObjeto: 0
  };
}

/**
 * Escribe las 4 causas no acreditables en `cols[startIdx..startIdx+3]` en orden SAT:
 * +0 Prorrata, +1 No cumple requisitos, +2 Exento, +3 No objeto.
 */
export function writeNonCreditableCols(
  cols: string[],
  startIdx: number,
  causes: Partial<DiotNonCreditableCauses>,
  roundAmt: (val: number | undefined) => string
): void {
  cols[startIdx] = roundAmt(causes.prorrata);
  cols[startIdx + 1] = roundAmt(causes.noRequisitos);
  cols[startIdx + 2] = roundAmt(causes.exento);
  cols[startIdx + 3] = roundAmt(causes.noObjeto);
}

export const DIOT_NON_CREDITABLE_KEYS = [
  'ivaNoAcreditable16', 'ivaNoAcreditable16Prorrata', 'ivaNoAcreditable16Exento', 'ivaNoAcreditable16NoObjeto',
  'ivaNoAcreditable8', 'ivaNoAcreditable8Prorrata', 'ivaNoAcreditable8Exento', 'ivaNoAcreditable8NoObjeto',
  'ivaNoAcreditableImportacionesTangibles', 'ivaNoAcreditableImportacionesTangiblesProrrata',
  'ivaNoAcreditableImportacionesTangiblesExento', 'ivaNoAcreditableImportacionesTangiblesNoObjeto',
  'ivaNoAcreditableImportacionesIntangibles', 'ivaNoAcreditableImportacionesIntangiblesProrrata',
  'ivaNoAcreditableImportacionesIntangiblesExento', 'ivaNoAcreditableImportacionesIntangiblesNoObjeto'
] as const;

export type DiotNonCreditableKey = (typeof DIOT_NON_CREDITABLE_KEYS)[number];

export function buildNonCreditableDelta(
  amt: Record<DiotNonCreditableKey, number>,
  sign: number
): Record<DiotNonCreditableKey, number> {
  return Object.fromEntries(DIOT_NON_CREDITABLE_KEYS.map((k) => [k, sign * amt[k]])) as Record<DiotNonCreditableKey, number>;
}

/** CR-03 (Art. 5-IV LIVA): descuenta proporcionalmente el IVA retenido del IVA 16%/8% inmediato del mes M. */
export function deductDiotIvaRetenidoProportionally(
  rawIva16: number,
  rawIva8: number,
  ivaRetenidoMxn: number
): { iva16: number; iva8: number } {
  const sum = rawIva16 + rawIva8;
  const ret = Math.min(sum, Math.max(0, ivaRetenidoMxn));
  if (ret <= 0 || sum <= 0) return { iva16: rawIva16, iva8: rawIva8 };
  const ret16 = rawIva8 === 0 ? ret : rawIva16 === 0 ? 0 : (ret * rawIva16) / sum;
  return { iva16: Math.max(0, rawIva16 - ret16), iva8: Math.max(0, rawIva8 - (ret - ret16)) };
}
