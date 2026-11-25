import type { Poliza } from '../types';

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Detector único (SQLite + Supabase) de póliza de provisión de impuestos federales del periodo:
 * concepto "provisión de impuestos" (con o sin acento, "federales" opcional) o referencias
 * `ISR-M{periodo}` / `IVA-M{periodo}` en sus movimientos (Ronda 16 · P1-02).
 */
export function isTaxProvisionPoliza(
  poliza: Pick<Poliza, 'concepto' | 'movements'>,
  periodo: number
): boolean {
  const concepto = stripAccents((poliza.concepto || '').toLowerCase());
  if (concepto.includes('provision de impuestos')) return true;
  const refs = new Set([`ISR-M${periodo}`, `IVA-M${periodo}`]);
  return poliza.movements.some((m) => refs.has((m.referencia || '').trim().toUpperCase()));
}
