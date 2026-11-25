import type { AccountWithBalance } from '../types';
import { toCents } from './invariants-and-math';

const stripAccents = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const SALE_ACCOUNT_PATTERN =
  /(venta|enajenacion|baja)\s+de\s+(activo|bienes|equipo|mobiliario|vehiculo)|(utilidad|perdida|ganancia)\s+(contable\s+)?(en|por)\s+(la\s+)?(venta|enajenacion|baja)/;

/** Cuenta de resultados que registra utilidad/pérdida por venta o baja de activo fijo. */
export function isAssetSaleResultAccount(acc: Pick<AccountWithBalance, 'type' | 'name'>): boolean {
  if (acc.type !== 'INGRESOS' && acc.type !== 'GASTOS' && acc.type !== 'COSTOS') return false;
  return SALE_ACCOUNT_PATTERN.test(stripAccents(acc.name));
}

/**
 * Ronda 16 (P1-12, NIF B-2): utilidad (+) / pérdida (-) contable por venta de activos fijos
 * dentro del flujo del periodo. Debe restarse de Operación (partida no monetaria) y
 * reclasificarse a Inversión como parte del producto de la enajenación.
 */
export function computeAssetSaleResultCents(
  leaves: readonly AccountWithBalance[],
  useComparativeOpening: boolean
): number {
  let total = 0;
  for (const a of leaves) {
    if (!isAssetSaleResultAccount(a)) continue;
    const flow = toCents(a.finalBalance) - (useComparativeOpening ? 0 : toCents(a.initialBalanceComputed));
    total += a.nature === 'ACREEDORA' ? flow : -flow;
  }
  return total;
}
