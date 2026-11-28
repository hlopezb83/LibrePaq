import type { AccountWithBalance, CfdiDocument, Poliza, RetencionDesgloseItem, ThirdPartyRecord } from '../types';
import { extractNominaTipoRegimen } from '../cfdi-xml-complements';
import { parseCalendarDate } from '../date-utils';
import { getCfdiExchangeRate } from './cash-basis-fiscal.helper';
import { fromCents, toCents } from './invariants-and-math';

const ASIMILADOS_NOMINA_REGIMENES = new Set(['05', '06', '07', '08', '09', '10', '11']);

const CANCEL_OR_NC_RE =
  /cancel|nota\s+de\s+cr[eé]dito|\bnc\b|devoluci[oó]n|reversi[oó]n|reclasific/i;
const SAT_PAYMENT_TEXT_RE =
  /\bsat\b|entero|pago\s+provisional|pago\s+de\s+impuestos|declaraci[oó]n|dyp|l[ií]nea\s+de\s+captura/i;
const PROVISION_OR_ACRED_113_RE =
  /provisi[oó]n|acreditamiento|compensaci[oó]n|entero|cierre/i;

/**
 * Calcula el neto por enterar de una subcuenta `216-*` en el periodo:
 * descuenta de `periodCharges` los cargos que liquidan `initialBalance` acreedor
 * o pólizas de pago al SAT, conservando reducciones por cancelaciones / NC.
 */
export function computeNet216AccountCents(
  a: AccountWithBalance,
  periodPolizas?: readonly Poliza[]
): number {
  const rawInit = toCents(a.initialBalanceComputed ?? a.initialBalance ?? 0);
  const initAcreedorCents = Math.max(0, a.nature === 'DEUDORA' ? -rawInit : rawInit);
  const rawChargesCents = Math.max(0, toCents(a.periodCharges));
  const rawCreditsCents = Math.max(0, toCents(a.periodCredits));

  let cancelCargoCents = 0;
  let satPayCargoCents = 0;

  if (periodPolizas && periodPolizas.length > 0) {
    for (const p of periodPolizas) {
      for (const m of p.movements) {
        if (m.accountId !== a.id && m.accountCode !== a.code) continue;
        const cargoCents = Math.max(0, toCents(m.cargo));
        if (cargoCents <= 0) continue;
        const text = `${p.concepto || ''} ${m.concepto || ''} ${m.referencia || ''}`;
        if (CANCEL_OR_NC_RE.test(text)) {
          cancelCargoCents += cargoCents;
          continue;
        }
        const hasCashCredit = p.movements.some(
          (om) =>
            om.abono > 0 &&
            (om.accountCode?.startsWith('101') ||
              om.accountCode?.startsWith('102') ||
              om.accountCode?.startsWith('103'))
        );
        if (p.tipo === 'EGRESO' || hasCashCredit || SAT_PAYMENT_TEXT_RE.test(text)) {
          satPayCargoCents += cargoCents;
        }
      }
    }
  }

  const nonCancelChargesCents = Math.max(0, rawChargesCents - cancelCargoCents);
  const discountCents = Math.min(nonCancelChargesCents, Math.max(satPayCargoCents, initAcreedorCents));
  const effectiveChargesCents = Math.max(0, rawChargesCents - discountCents);
  return Math.max(0, rawCreditsCents - effectiveChargesCents);
}

export interface Isr113MovementLike {
  cargo?: number | null;
  abono?: number | null;
  referencia?: string | null;
  concepto?: string | null;
}

export function isContaminated113Concept(concepto?: string | null): boolean {
  const lower = (concepto ?? '').toLowerCase();
  return lower.includes('subsidio al empleo') || lower.includes('impuesto local');
}

export function isProvisionOrAcred113Abono(
  referencia?: string | null,
  concepto?: string | null
): boolean {
  const refUpper = (referencia ?? '').trim().toUpperCase();
  if (/^ISR-M/i.test(refUpper)) return true;
  return PROVISION_OR_ACRED_113_RE.test((concepto ?? '').toLowerCase());
}

/**
 * Calcula el ISR retenido neto en `113-02-001` sumando cargos válidos
 * (excluyendo subsidio al empleo e impuesto local) y restando abonos por
 * Notas de Crédito / cancelaciones emitidas (distintos a provisión/acreditamiento ISR).
 */
export function computeNet113RetainedIsrCents(
  movs: ReadonlyArray<Isr113MovementLike>
): number {
  let netCents = 0;
  for (const m of movs) {
    if (isContaminated113Concept(m.concepto)) continue;
    netCents += Math.max(0, toCents(m.cargo ?? 0));
    const abonoCents = Math.max(0, toCents(m.abono ?? 0));
    if (abonoCents > 0 && !isProvisionOrAcred113Abono(m.referencia, m.concepto)) {
      netCents -= abonoCents;
    }
  }
  return Math.max(0, netCents);
}

/**
 * Abonos de periodo en `113-01-002` (IVA retenido a favor) que NO son provisión/acreditamiento
 * (cancelaciones / NC emitidas): se restan de `periodCharges` para depurar `tbIvaFavor` (Ronda 16 · P2-01).
 */
export function extractIvaFavorPeriodDeductionsCents(
  accIvaFavor: AccountWithBalance | undefined,
  periodPolizas?: readonly Poliza[]
): number {
  if (!accIvaFavor || !periodPolizas || periodPolizas.length === 0) return 0;
  let deductionCents = 0;
  for (const p of periodPolizas) {
    for (const m of p.movements) {
      if (m.accountId !== accIvaFavor.id && m.accountCode !== accIvaFavor.code) continue;
      const abonoCents = Math.max(0, toCents(m.abono));
      if (abonoCents > 0 && !isProvisionOrAcred113Abono(m.referencia, m.concepto)) {
        deductionCents += abonoCents;
      }
    }
  }
  return deductionCents;
}

/**
 * Extrae del periodo los cargos contaminados (subsidio/local) y abonos por NC
 * emitidas sobre `113-02-001` para depurar `periodCharges` en la balanza del mes.
 */
export function extract113PeriodDeductionsCents(
  accIsrFavor: AccountWithBalance | undefined,
  periodPolizas?: readonly Poliza[]
): number {
  if (!accIsrFavor || !periodPolizas || periodPolizas.length === 0) return 0;
  let deductionCents = 0;
  for (const p of periodPolizas) {
    for (const m of p.movements) {
      if (m.accountId !== accIsrFavor.id && m.accountCode !== accIsrFavor.code) continue;
      if (isContaminated113Concept(m.concepto)) {
        deductionCents += Math.max(0, toCents(m.cargo));
        continue;
      }
      const abonoCents = Math.max(0, toCents(m.abono));
      if (abonoCents > 0 && !isProvisionOrAcred113Abono(m.referencia, m.concepto)) {
        deductionCents += abonoCents;
      }
    }
  }
  return deductionCents;
}

/** Desglosa retenciones de ISR (incl. 216.02 Asimilados) e IVA desde CFDIs cuando no hay saldo en balanza 216. */
export function appendCfdiRetencionesDesgloseFallback(params: {
  retencionesDesglose: RetencionDesgloseItem[];
  needIsrFallback: boolean;
  needIvaFallback: boolean;
  isrRetenidoPorPagar: number;
  ivaRetenidoPorPagar: number;
  cfdis: readonly CfdiDocument[];
  thirdParties?: readonly ThirdPartyRecord[];
  polizaIdsInPeriod?: ReadonlySet<string>;
  ejercicio: number;
  periodo: number;
}): void {
  const {
    retencionesDesglose, needIsrFallback, needIvaFallback, isrRetenidoPorPagar,
    ivaRetenidoPorPagar, cfdis, thirdParties, polizaIdsInPeriod, ejercicio, periodo
  } = params;
  if (!needIsrFallback && !needIvaFallback) return;
  const tpMap = new Map((thirdParties ?? []).filter((t) => t.rfc).map((t) => [t.rfc.trim().toUpperCase(), t]));
  const targetPer = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  let s21601 = 0, s21602 = 0, s21603 = 0, s21604 = 0, s21609 = 0, i4 = 0, i1067 = 0;
  for (const d of cfdis) {
    if (d.statusSat === 'CANCELADO' || d.tipoComprobante === 'T') continue;
    if (d.tipoComprobante !== 'N' && d.tipoComprobante !== 'P' && d.metodoPago === 'PPD') continue;
    const eff = d.tipoComprobante === 'P' || d.tipoComprobante === 'N' ? (d.fechaPago || d.fecha) : d.fecha;
    const cal = parseCalendarDate(eff, ejercicio, targetPer);
    const inP = cal.year === ejercicio && (cal.month === targetPer || Boolean(polizaIdsInPeriod && d.polizaId && polizaIdsInPeriod.has(d.polizaId)));
    if (!inP) continue;
    const tc = getCfdiExchangeRate(d);
    const sign = d.tipoComprobante === 'E' ? -1 : 1;
    const baseC = d.tipoComprobante === 'P' ? toCents(d.total * tc) : Math.max(0, toCents((d.subtotal - (d.descuento || 0)) * tc));
    if (needIsrFallback && d.isrRetenido > 0) {
      const retC = sign * toCents(d.isrRetenido * tc);
      if (d.tipoComprobante === 'N' && d.direction === 'EMITIDO') {
        if (ASIMILADOS_NOMINA_REGIMENES.has(extractNominaTipoRegimen(d.xmlRaw))) s21602 += retC;
        else s21601 += retC;
      } else if (d.direction === 'RECIBIDO') {
        const tpOp = tpMap.get(d.emisorRfc.trim().toUpperCase())?.tipoOperacionDiot;
        if ((baseC > 0 && Math.abs(Math.abs(retC) / baseC - 0.0125) < 0.002) || /resico/i.test(d.conceptoPrincipal)) s21609 += retC;
        else if (/renta|arrendamiento/i.test(d.conceptoPrincipal) || tpOp === '06') s21603 += retC;
        else s21604 += retC;
      }
    }
    if (needIvaFallback && d.direction === 'RECIBIDO' && d.ivaRetenido > 0) {
      const retC = sign * toCents(d.ivaRetenido * tc);
      if (baseC > 0 && Math.abs(Math.abs(retC) / baseC - 0.04) < 0.008) i4 += retC;
      else i1067 += retC;
    }
  }
  if (needIsrFallback) {
    if (s21601 > 0) retencionesDesglose.push({ code: '216-01-001', satGroupCode: '216.01', name: 'ISR Retenido Sueldos y Salarios (CFDIs)', tipo: 'ISR', amount: fromCents(s21601) });
    if (s21602 > 0) retencionesDesglose.push({ code: '216-01-006', satGroupCode: '216.02', name: 'ISR Retenido Asimilados a Salarios (CFDIs)', tipo: 'ISR', amount: fromCents(s21602) });
    if (s21603 > 0) retencionesDesglose.push({ code: '216-03-001', satGroupCode: '216.03', name: 'ISR Retenido Arrendamiento (CFDIs)', tipo: 'ISR', amount: fromCents(s21603) });
    if (s21604 > 0) retencionesDesglose.push({ code: '216-04-001', satGroupCode: '216.04', name: 'ISR Retenido Honorarios (CFDIs)', tipo: 'ISR', amount: fromCents(s21604) });
    if (s21609 > 0) retencionesDesglose.push({ code: '216-09-001', satGroupCode: '216.09', name: 'ISR Retenido RESICO 1.25% (CFDIs)', tipo: 'ISR', amount: fromCents(s21609) });
    if (s21601 + s21602 + s21603 + s21604 + s21609 <= 0) retencionesDesglose.push({ code: '216-01-001', satGroupCode: '216.04', name: 'ISR Retenido por Pagar (CFDIs)', tipo: 'ISR', amount: isrRetenidoPorPagar });
  }
  if (needIvaFallback) {
    if (i4 > 0) retencionesDesglose.push({ code: '216-10-001', satGroupCode: '216.10', name: 'IVA Retenido 4% Autotransporte (CFDIs)', tipo: 'IVA', amount: fromCents(i4) });
    if (i1067 > 0) retencionesDesglose.push({ code: '216-10-002', satGroupCode: '216.10', name: 'IVA Retenido 10.6667% (2/3 IVA) (CFDIs)', tipo: 'IVA', amount: fromCents(i1067) });
    if (i4 + i1067 <= 0) retencionesDesglose.push({ code: '216-01-002', satGroupCode: '216.10', name: 'IVA Retenido por Pagar (CFDIs)', tipo: 'IVA', amount: ivaRetenidoPorPagar });
  }
}
