import type { Account, CfdiDocument } from '../types';
import type { AutoPolizaMovementDraft } from './auto-poliza-types';
import { makeDraft, toMxnCents } from './auto-poliza-movement';
import { toCents } from './invariants-and-math';

function findRateAccount(accounts: readonly Account[], pfx: string, satGroups: readonly string[], nameRe: RegExp): Account | undefined {
  return (
    accounts.find((a) => a.isAffectable && satGroups.includes(a.satGroupCode ?? '')) ??
    accounts.find((a) => a.isAffectable && a.code.startsWith(pfx) && nameRe.test(a.name))
  );
}

export function appendSplitIncomeMovements(
  movements: AutoPolizaMovementDraft[], cfdi: CfdiDocument, accounts: readonly Account[],
  accDefault: Account, emitidaSubtotalCents: number, ref: string, opOverride?: string
): void {
  const tb = cfdi.taxBreakdown as (CfdiDocument['taxBreakdown'] & { baseNoObjeto?: number }) | null | undefined;
  const b16 = tb ? Math.max(0, toCents(tb.base16)) : 0;
  const b8 = tb ? Math.max(0, toCents(tb.base8)) : 0;
  const b0 = tb ? Math.max(0, toCents(tb.base0)) : 0;
  const bEx = tb ? Math.max(0, toCents(tb.baseExento)) : 0;
  const bNoObj = tb ? Math.max(0, toCents(tb.baseNoObjeto ?? 0)) : 0;
  const rawTotal = b16 + b8 + b0 + bEx + bNoObj;
  if (opOverride || rawTotal <= 0 || emitidaSubtotalCents <= 0) {
    movements.push(makeDraft(accDefault, ref, 0, emitidaSubtotalCents, cfdi.conceptoPrincipal));
    return;
  }
  const acc8 = b8 > 0 ? findRateAccount(accounts, '401', [], /8%|frontera/i) : undefined;
  const acc0 = b0 > 0 ? findRateAccount(accounts, '401', ['401.04', '401.10'], /\b0%|tasa\s*0/i) : undefined;
  const accEx = bEx > 0 ? findRateAccount(accounts, '401', ['401.07'], /exent/i) : undefined;
  const accNoObj = bNoObj > 0 ? findRateAccount(accounts, '401', [], /no\s*objeto/i) : undefined;
  const grouped = new Map<string, { acc: Account; weight: number; label: string }>();
  for (const p of [
    { acc: accDefault, weight: b16, label: cfdi.conceptoPrincipal, key: accDefault.id },
    { acc: acc8 ?? accDefault, weight: b8, label: `${cfdi.conceptoPrincipal} (Tasa 8%)`, key: (acc8 ?? accDefault).id },
    { acc: acc0 ?? accDefault, weight: b0, label: `${cfdi.conceptoPrincipal} (Tasa 0%)`, key: (acc0 ?? accDefault).id },
    { acc: accEx ?? accDefault, weight: bEx, label: `${cfdi.conceptoPrincipal} (Exento)`, key: (accEx ?? accDefault).id },
    { acc: accNoObj ?? accDefault, weight: bNoObj, label: `${cfdi.conceptoPrincipal} (No Objeto)`, key: `${(accNoObj ?? accDefault).id}:noObj` }
  ]) {
    if (p.weight <= 0) continue;
    const cur = grouped.get(p.key);
    if (cur) cur.weight += p.weight;
    else grouped.set(p.key, { acc: p.acc, weight: p.weight, label: p.label });
  }
  const entries = [...grouped.values()];
  if (entries.length <= 1) {
    const single = entries[0];
    movements.push(makeDraft(single?.acc ?? accDefault, ref, 0, emitidaSubtotalCents, bNoObj > 0 && b16 === 0 && b8 === 0 && b0 === 0 && bEx === 0 ? `${cfdi.conceptoPrincipal} (No Objeto)` : cfdi.conceptoPrincipal));
    return;
  }
  let assigned = 0;
  entries.forEach((e, idx) => {
    const cents = idx === entries.length - 1 ? Math.max(0, emitidaSubtotalCents - assigned) : Math.round((emitidaSubtotalCents * e.weight) / rawTotal);
    assigned += cents;
    if (cents > 0) movements.push(makeDraft(e.acc, ref, 0, cents, e.label));
  });
}

export function appendSplitEmitidaIvaMovements(
  movements: AutoPolizaMovementDraft[], cfdi: CfdiDocument, accounts: readonly Account[],
  accIvaDefault: Account, esPagado: boolean, ivaCents: number, ref: string
): void {
  if (ivaCents <= 0) return;
  const tb = cfdi.taxBreakdown;
  const i16 = tb ? Math.max(0, toMxnCents(tb.iva16, cfdi)) : 0;
  const i8 = tb ? Math.max(0, toMxnCents(tb.iva8, cfdi)) : 0;
  const netSub = Math.max(0, toMxnCents(cfdi.subtotal, cfdi) - toMxnCents(cfdi.descuento, cfdi));
  const inferred8 = !tb && netSub > 0 && Math.abs(ivaCents / netSub - 0.08) < 0.015;
  const accIva8 = (i8 > 0 || inferred8) ? findRateAccount(accounts, esPagado ? '208' : '209', [], /8%|frontera/i) : undefined;
  if (i8 > 0 && i16 > 0) {
    if (accIva8 && accIva8.id !== accIvaDefault.id) {
      const c8 = Math.min(ivaCents, Math.round((ivaCents * i8) / (i16 + i8)));
      movements.push(makeDraft(accIvaDefault, ref, 0, ivaCents - c8, `IVA 16% ${ref}`), makeDraft(accIva8, ref, 0, c8, `IVA 8% ${ref}`));
    } else {
      movements.push(makeDraft(accIvaDefault, ref, 0, ivaCents, `IVA 16% / 8% ${ref}`));
    }
    return;
  }
  movements.push(makeDraft((i8 > 0 || inferred8) ? (accIva8 ?? accIvaDefault) : accIvaDefault, ref, 0, ivaCents, `${(i8 > 0 || inferred8) ? 'IVA 8%' : 'IVA 16%'} ${ref}`));
}
