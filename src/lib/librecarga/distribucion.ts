import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { amountCents, currencyRate, effectiveAccount, fail } from './cuentas';
import { mxnCents } from './moneda';
import type { Movement, PlanContext, Proposal } from './types';

function dividir(total: number, weights: number[]): number[] {
  const suma = weights.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(suma) || suma <= 0) {
    fail('La distribución por embarque requiere importes positivos.');
  }
  // Repartir los centavos restantes por mayor residuo, con desempate por orden de origen.
  const den = BigInt(suma), parts = weights.map((w) => BigInt(total) * BigInt(w));
  const result = parts.map((n) => Number(n / den));
  const orden = parts.map((n, i) => ({ i, residuo: Number(n % den) })).sort((a, b) =>
    b.residuo - a.residuo || a.i - b.i
  );
  const resto = total - result.reduce((a, b) => a + b, 0);
  for (const { i } of orden.slice(0, resto)) result[i] = (result[i] ?? 0) + 1;
  return result;
}
export function allocate(row: Movement, p: Proposal, ctx: PlanContext): Movement[] {
  const allocations = p.data.allocations ?? [];
  if (!allocations.length) return [row];
  const weights = allocations.map((a) => amountCents(a.amount));
  if (weights.some((w) => w <= 0)) fail('Revisa el desglose por embarque. Hay un importe vacío o negativo.');
  const original = toCents(row.cargo || row.abono);
  const origen = weights.reduce((a, b) => a + b, 0);
  const mxn = mxnCents(fromCents(origen), currencyRate(p.data.currency, p.data.rate));
  if (Math.abs(mxn - original) > 1 && Math.abs(origen - toCents(p.data.amount)) > 1) {
    fail('El desglose de embarques está incompleto para el concepto económico.');
  }
  if (
    allocations.some((a) => a.thirdParty) && allocations.some((a) => !a.thirdParty) &&
    Math.abs(mxn - original) > 1
  ) {
    fail(
      'Identifica el importe neto de cada partida propia y por cuenta de terceros antes de distribuir impuestos.',
    );
  }
  const importes = dividir(original, weights);
  const auxiliares = row.cargoMe || row.abonoMe ? dividir(toCents(row.cargoMe || row.abonoMe), weights) : [];
  return allocations.flatMap((a, i) => {
    const keys = ['segment:' + a.shipmentId, 'mode:' + a.mode];
    const id = keys.map((key) =>
      ctx.mappings.find((m) => m.company_id === ctx.companyId && m.key === key)?.segment_id
    ).find(Boolean);
    if (!ctx.segments.some((s) => s.companyId === ctx.companyId && s.id === id && s.isActive)) {
      fail('Configura un segmento vigente para ' + a.reference + ' (' + keys.join(' o ') + ').');
    }
    const cuenta = a.thirdParty
      ? effectiveAccount(ctx, 'role:third_party')
      : a.category
      ? effectiveAccount(ctx, 'category:' + p.kind + ':' + a.category)
      : null;
    if (a.thirdParty && cuenta && !['ACTIVO', 'PASIVO'].includes(cuenta.type)) {
      fail('Los importes por cuenta de terceros requieren una cuenta de balance.');
    }
    const centavos = importes[i] ?? 0;
    if (!centavos) return [];
    return [{
      ...row,
      ...(cuenta ? { accountId: cuenta.id, accountCode: cuenta.code, accountName: cuenta.name } : {}),
      cargo: row.cargo ? fromCents(centavos) : 0,
      abono: row.abono ? fromCents(centavos) : 0,
      ...(auxiliares.length
        ? {
          cargoMe: row.cargoMe ? fromCents(auxiliares[i] ?? 0) : 0,
          abonoMe: row.abonoMe ? fromCents(auxiliares[i] ?? 0) : 0,
        }
        : {}),
      shipmentId: a.shipmentId,
      businessSegmentId: id,
      referencia: a.reference || a.shipmentId,
      concepto: row.concepto,
    }];
  });
}
