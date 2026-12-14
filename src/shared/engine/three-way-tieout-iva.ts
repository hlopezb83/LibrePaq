import type { Poliza } from '../types';
import { toCents } from './invariants-and-math';

export function isIvaAccount(
  code: string,
  satGroupCode?: string | null
): 'IVA_118' | 'IVA_208' | null {
  const cleanCode = (code || '').trim();
  const cleanSat = (satGroupCode || '').trim();
  if (cleanCode.startsWith('208-01') || cleanCode.startsWith('208.01') || cleanSat.startsWith('208.01')) {
    return 'IVA_208';
  }
  if (
    cleanCode.startsWith('118-01') ||
    cleanCode.startsWith('118.01') ||
    cleanSat.startsWith('118.01') ||
    cleanCode.startsWith('118-02') ||
    cleanCode.startsWith('118.02') ||
    cleanSat.startsWith('118.02')
  ) {
    return 'IVA_118';
  }
  return null;
}

export function isMonthlyIvaProvisionPoliza(pol: Poliza): boolean {
  const origin = String((pol as { origin?: string }).origin || '');
  if (origin === 'CIERRE_MENSUAL' || origin === 'FISCAL_PROVISION') return true;
  if (pol.movements.some((m) => /^IVA-M\d*/i.test((m.referencia || '').trim()))) return true;

  const polHasCfdi = Boolean(pol.cfdiUuid || (pol.cfdiUuids && pol.cfdiUuids.length > 0));
  if (polHasCfdi) return false;

  let hasIva208 = false;
  let hasIva118 = false;
  let has213or113 = false;
  let has119 = false;
  for (const m of pol.movements) {
    const code = (m.accountCode || '').trim();
    const ivaKind = isIvaAccount(code);
    if (ivaKind === 'IVA_208') hasIva208 = true;
    else if (ivaKind === 'IVA_118') hasIva118 = true;
    else if (
      code.startsWith('213-01') ||
      code.startsWith('213.01') ||
      code.startsWith('113-01') ||
      code.startsWith('113.01')
    ) {
      has213or113 = true;
    } else if (code.startsWith('119-01') || code.startsWith('119.01')) {
      has119 = true;
    }
  }
  return (hasIva208 || hasIva118) && (has213or113 || (hasIva208 && (hasIva118 || has119)));
}

export function detectManualIvaCauses(
  polizas: readonly Poliza[],
  ejercicio?: number,
  periodo?: number
): { count: number; impactCents: number } {
  let count = 0;
  let impactCents = 0;
  for (const pol of polizas) {
    if (ejercicio !== undefined && periodo !== undefined) {
      if (pol.ejercicio !== ejercicio || pol.periodo !== periodo) continue;
    }
    if (isMonthlyIvaProvisionPoliza(pol)) continue;
    const polHasCfdi = Boolean(pol.cfdiUuid || (pol.cfdiUuids && pol.cfdiUuids.length > 0));
    let polManualIvaCents = 0;
    for (const mov of pol.movements) {
      if (!isIvaAccount((mov.accountCode || '').trim())) continue;
      if (!polHasCfdi && !mov.cfdiUuid) {
        polManualIvaCents += Math.max(toCents(mov.cargo), toCents(mov.abono));
      }
    }
    if (polManualIvaCents > 0) {
      count += 1;
      impactCents += polManualIvaCents;
    }
  }
  return { count, impactCents };
}
