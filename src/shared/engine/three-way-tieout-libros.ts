import type { AccountWithBalance, CfdiDocument, DiotSupplierRow, Poliza } from '../types';
import { toCents } from './invariants-and-math';
import { isIvaAccount, isMonthlyIvaProvisionPoliza } from './three-way-tieout.helpers';

/** Ingresos: 401-403 (+ 702 productos RIF). 402 es contra-cuenta (devoluciones) y netea por naturaleza. */
export const isRevenueCode = (code: string) =>
  code.startsWith('401') || code.startsWith('402') || code.startsWith('403') || code.startsWith('702');

/** Costos/gastos: 501/502/503 (503 = devoluciones s/compras, netea), 601-603, 701 (gastos RIF), 801-01-002. */
export const isExpenseResultCode = (code: string) =>
  !code.startsWith('601-01-006') &&
  (code.startsWith('501') ||
    code.startsWith('502') ||
    code.startsWith('503') ||
    code.startsWith('601') ||
    code.startsWith('602') ||
    code.startsWith('603') ||
    code.startsWith('701') ||
    code.startsWith('801-01-002'));

const isFixedAssetCode = (code: string) => /^15[1-7]/.test(code);

const isExpenseOrAssetCode = (code: string) =>
  isExpenseResultCode(code) || code.startsWith('115') || isFixedAssetCode(code);

/**
 * Suma las devoluciones/descuentos reportados en el layout DIOT (campos 9, 11, 13, 15 y 17)
 * para netearlos de los actos pagados (los actos se acumulan en bruto por proveedor).
 */
export function sumDiotDevolucionesCents(rows: readonly Pick<DiotSupplierRow, 'batchLine'>[]): number {
  const devColumns = [8, 10, 12, 14, 16];
  let total = 0;
  for (const r of rows) {
    const cols = (r.batchLine || '').split('|');
    for (const idx of devColumns) {
      const value = Number(cols[idx] || 0);
      if (Number.isFinite(value) && value > 0) total += toCents(value);
    }
  }
  return total;
}

export function computeContabilidadPillar(params: {
  trialBalance: readonly AccountWithBalance[];
  polizas: readonly Poliza[];
  cfdis: readonly CfdiDocument[];
  ejercicio: number;
  periodo: number;
}) {
  const { trialBalance, polizas, cfdis, ejercicio, periodo } = params;
  const affectable = trialBalance.filter((a) => a.isAffectable !== false);
  let ingCents = 0;
  let gasCents = 0;
  let iva208Cents = 0;
  let iva118Cents = 0;
  let bancosCargosCents = 0;
  let bancosAbonosCents = 0;

  for (const acc of affectable) {
    const code = (acc.code || '').trim();
    const charges = toCents(acc.periodCharges);
    const credits = toCents(acc.periodCredits);
    const ivaKind = isIvaAccount(code, acc.satGroupCode);

    if (isRevenueCode(code)) {
      ingCents += credits - charges;
    } else if (isFixedAssetCode(code)) {
      gasCents += charges;
    } else if (isExpenseOrAssetCode(code)) {
      gasCents += charges - credits;
    } else if (ivaKind === 'IVA_208') {
      iva208Cents += credits - charges;
    } else if (ivaKind === 'IVA_118') {
      iva118Cents += charges - credits;
    } else if (code.startsWith('102')) {
      bancosCargosCents += charges;
      bancosAbonosCents += credits;
    }
  }

  const nominaUuids = new Set<string>();
  const nominaPolizaIds = new Set<string>();
  for (const doc of cfdis) {
    if (doc.statusSat === 'CANCELADO' || doc.tipoComprobante !== 'N') continue;
    const upper = (doc.uuid || '').trim().toUpperCase();
    if (upper) nominaUuids.add(upper);
    if (doc.polizaId) nominaPolizaIds.add(doc.polizaId);
  }

  for (const pol of polizas) {
    if (pol.ejercicio !== ejercicio || pol.periodo !== periodo) continue;

    if (isMonthlyIvaProvisionPoliza(pol)) {
      let polIva118NetCents = 0;
      let polNonCreditable601012Cents = 0;
      for (const m of pol.movements) {
        const mCode = (m.accountCode || '').trim();
        const ivaKind = isIvaAccount(mCode);
        if (ivaKind === 'IVA_208') iva208Cents -= toCents(m.abono) - toCents(m.cargo);
        else if (ivaKind === 'IVA_118') polIva118NetCents += toCents(m.cargo) - toCents(m.abono);
        else if (mCode.startsWith('601-01-012')) polNonCreditable601012Cents += toCents(m.cargo) - toCents(m.abono);
        else if (mCode.startsWith('801-01-002')) gasCents -= toCents(m.cargo) - toCents(m.abono);
      }
      // Excluir abonos a 118 originados por IVA no acreditable Art. 5 LIVA (601-01-012) de la reversión.
      const excludedCreditCents = Math.min(Math.max(0, polNonCreditable601012Cents), Math.max(0, -polIva118NetCents));
      iva118Cents -= polIva118NetCents + excludedCreditCents;
    }

    const origin = String((pol as { origin?: string }).origin || '');
    if (periodo === 13 && origin === 'CIERRE_ANUAL') {
      for (const m of pol.movements) {
        const code = (m.accountCode || '').trim();
        if (isRevenueCode(code)) ingCents -= toCents(m.abono) - toCents(m.cargo);
        else if (isExpenseResultCode(code)) gasCents -= toCents(m.cargo) - toCents(m.abono);
      }
      continue;
    }

    const polUuids = [pol.cfdiUuid, ...(pol.cfdiUuids ?? [])]
      .map((u) => (u || '').trim().toUpperCase())
      .filter(Boolean);
    const isPolNomina =
      nominaPolizaIds.has(pol.id) || polUuids.some((u) => nominaUuids.has(u));

    for (const m of pol.movements) {
      const movUuid = (m.cfdiUuid || '').trim().toUpperCase();
      const isMovNomina = movUuid ? nominaUuids.has(movUuid) : isPolNomina;
      if (!isMovNomina) continue;
      if (isExpenseResultCode((m.accountCode || '').trim())) {
        gasCents -= toCents(m.cargo) - toCents(m.abono);
      }
    }
  }

  return {
    ingCents,
    gasCents,
    iva208Cents,
    iva118Cents,
    bancosCargosCents,
    bancosAbonosCents,
    bancosNetoCents: bancosCargosCents - bancosAbonosCents
  };
}
