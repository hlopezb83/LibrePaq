import type { FiscalWorkpaperResponse } from '../types';

/**
 * Redondeo oficial conforme al Artículo 20 del CFF para declaraciones SAT (DyP):
 * - Fracciones de 1 a 50 centavos (<= 0.50) bajan al peso entero inmediato anterior.
 * - Fracciones de 51 a 99 centavos (> 0.50) suben al peso entero inmediato siguiente.
 * Por defecto recibe pesos MXN; con `{ isCents: true }` recibe centavos enteros.
 */
export function roundArt20Cff(centsOrPesos: number, opts?: { isCents?: boolean }): number {
  if (!Number.isFinite(centsOrPesos)) return 0;
  const totalCents = opts?.isCents ? Math.round(centsOrPesos) : Math.round(centsOrPesos * 100);
  const sign = totalCents < 0 ? -1 : 1;
  const absCents = Math.abs(totalCents);
  const whole = Math.floor(absCents / 100);
  const fracCents = absCents % 100;
  const roundedWhole = fracCents > 50 ? whole + 1 : whole;
  return roundedWhole === 0 ? 0 : sign * roundedWhole;
}

export function fmtDypPesos(val: number): string {
  const whole = roundArt20Cff(val);
  return whole.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
}

export function fmtExactMxn(val: number): string {
  return val.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function computeSatDypRetencionesRounded(workpaper: FiscalWorkpaperResponse): {
  retIsrPesos: number;
  retIvaPesos: number;
  totalRetPesos: number;
} {
  const cap = workpaper.resumenLineaCapturaSat;
  const desglose = workpaper.retencionesDesglose ?? [];
  const isrItems = desglose.filter((r) => r.tipo === 'ISR');
  const ivaItems = desglose.filter((r) => r.tipo === 'IVA');
  const retIsrPesos = isrItems.length > 0
    ? isrItems.reduce((sum, r) => sum + roundArt20Cff(r.amount), 0)
    : roundArt20Cff(cap.retencionesIsrPorEnterar);
  const retIvaPesos = ivaItems.length > 0
    ? ivaItems.reduce((sum, r) => sum + roundArt20Cff(r.amount), 0)
    : roundArt20Cff(cap.retencionesIvaPorEnterar);
  return { retIsrPesos, retIvaPesos, totalRetPesos: retIsrPesos + retIvaPesos };
}
