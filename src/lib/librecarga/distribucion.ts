import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { amountCents, currencyRate, effectiveAccount, fail } from './cuentas';
import { mxnCents } from './moneda';
import type { Movement, PlanContext, Proposal } from './types';
import { purchaseClassifier } from './clasificarCompra';
import { splitMovement } from './reparto';
import { accrual, validateAccrualAccount } from './devengos';

export function allocate(row: Movement, p: Proposal, ctx: PlanContext): Movement[] {
  const allocations = p.data.allocations ?? [];
  const classify = purchaseClassifier(p, ctx);
  if (!allocations.length) return classify(row);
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
  const parts = splitMovement(row, weights);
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
    if (cuenta && accrual(p.kind)) {
      validateAccrualAccount(a.thirdParty ? 'role:third_party' : 'category:' + p.kind + ':' + a.category, cuenta);
    }
    const part = parts[i];
    if (!part || !part.cargo && !part.abono) return [];
    const movement = {
      ...part,
      ...(cuenta ? { accountId: cuenta.id, accountCode: cuenta.code, accountName: cuenta.name } : {}),
      shipmentId: a.shipmentId,
      businessSegmentId: id,
      referencia: a.reference || a.shipmentId,
      concepto: row.concepto,
    };
    return cuenta ? [movement] : classify(movement);
  });
}
