import { fromCents } from '../../shared/engine/invariants-and-math';
import { mxnCents } from './moneda';
import { amountCents, currencyRate, effectiveAccount, fail, line, trade } from './cuentas';
import { isUnappliedBankEvent, unappliedCounterpart } from './sinAplicacion';
import type { Movement, PlanContext, Proposal } from './types';
import { bankLine, positive } from './traspasos';

// Una factura puede recibir varias aplicaciones. Lo que no se repite es la aplicación de origen.
export function checkApplicationIds(p: Proposal) {
  const ids = new Set<string>();
  for (const row of p.data.applications ?? []) {
    const id = row.id?.trim().toLowerCase();
    if (!id || ids.has(id)) fail('Falta el identificador de una aplicación o la aplicación está repetida.');
    ids.add(id);
  }
}

// El tope de este lote es la factura original. La RPC contrasta además el saldo entre lotes.
export function applicationGuard(p: Proposal, ctx: PlanContext, receipt: boolean) {
  checkApplicationIds(p);
  const totals = new Map<string, number>();
  let counterpart = p.data.rfc?.trim().toUpperCase();
  return (a: {uuid?: string | null; currency: string; amount: number; applied: number; rate?: number | null}) => {
    if (a.currency === p.data.currency && amountCents(a.applied) !== amountCents(a.amount)) {
      fail('El importe aplicado en la moneda del pago no coincide con la transferencia.');
    }
    if (!a.uuid) return;
    const uuid = a.uuid.toUpperCase();
    const matches = ctx.documents.filter((i) => i.companyId === ctx.companyId && i.uuid.toUpperCase() === uuid);
    const doc = matches[0];
    if (!doc || matches.length !== 1 || doc.statusSat !== 'VIGENTE' || doc.tipoComprobante !== 'I' ||
      doc.libreCargaReversed || doc.direction !== (receipt ? 'EMITIDO' : 'RECIBIDO')) {
      fail('Confirma la factura relacionada vigente en la bóveda.');
    }
    const own = (receipt ? doc.emisorRfc : doc.receptorRfc)?.trim().toUpperCase();
    const other = (receipt ? doc.receptorRfc : doc.emisorRfc)?.trim().toUpperCase();
    if (!own || !other || own !== ctx.companyRfc?.trim().toUpperCase() || counterpart && other !== counterpart) {
      fail('El RFC de la empresa o contraparte difiere del comprobante aplicado.');
    }
    counterpart = other;
    if (a.currency !== doc.moneda) fail('La moneda aplicada difiere de la factura.');
    if (a.rate != null) currencyRate(a.currency, a.rate);
    if (doc.tipoCambioInvalido || (a.rate != null && p.data.applications?.length &&
      (!Number.isFinite(a.rate) || Math.abs(a.rate - doc.tipoCambio) > 0.0001))) {
      fail('La paridad documental de la aplicación no corresponde a la factura.');
    }
    const total = (totals.get(uuid) ?? 0) + amountCents(a.applied);
    if (total > amountCents(doc.total)) fail('El importe aplicado excede el total de la factura.');
    totals.set(uuid, total);
    return doc;
  };
}

export function appliedValue(nominal: number, currency: string, value: number | null | undefined): number {
  if (value === undefined) return nominal;
  const exact = positive(value ?? undefined, 'saldo aplicado en pesos');
  const cents = amountCents(exact);
  if (currency === 'MXN' || fromCents(cents) !== exact || Math.abs(cents - nominal) > 1) {
    fail('Verifica el redondeo de la aplicación en moneda documental.');
  }
  return cents;
}

export function addRounding(p: Proposal, ctx: PlanContext, rows: Movement[], rounding: number) {
  if (!rounding) return;
  const account = effectiveAccount(ctx, 'role:rounding');
  if (
    account.currency !== 'MXN' || !['GASTOS', 'INGRESOS', 'COSTOS'].includes(account.type) ||
    rows.some((r) => r.accountId === account.id) ||
    ctx.mappings.some((m) => m.company_id === ctx.companyId && m.account_id === account.id &&
      ['role:fx_gain', 'role:fx_loss'].includes(m.key))
  ) fail('Elige una cuenta de resultados en pesos exclusiva para el redondeo de parcialidades.');
  rows.push({ ...line(p, account, rounding), concepto: 'Redondeo de parcialidades · ' + p.data.reference });
}

export function postedAccount(ctx: PlanContext, id: string | null | undefined) {
  if (!id) return undefined;
  return ctx.accounts.find(a => a.id === id && a.companyId === ctx.companyId && a.isAffectable)
    ?? fail('El auxiliar original no está disponible. Revisa la póliza vinculada.');
}
export function settlement(p: Proposal, ctx: PlanContext, receipt: boolean): Movement[] {
  const d = p.data, sign = receipt ? 1 : -1, cash = bankLine(p, ctx, sign);
  if (isUnappliedBankEvent(p)) return [cash, unappliedCounterpart(p, ctx, receipt)];
  const applications = d.applications?.length
    ? d.applications
    : [{ uuid: d.relatedUuid, amount: d.amount, applied: d.amount, currency: d.currency, rate: d.rate }];
  const applied = applications.reduce((n, a) => n + amountCents(positive(a.amount, 'aplicación')), 0);
  if (applied !== amountCents(d.amount)) fail('El movimiento no coincide con la suma de las aplicaciones.');
  // Un único cargo bancario se convierte una vez. Las aplicaciones se
  // valúan por documento y la suma puede diferir en más de un centavo.
  const paymentRate = currencyRate(d.currency, d.rate);
  let rounding = sign * (applications.reduce((sum, a) => sum + mxnCents(a.amount, paymentRate), 0)
    - mxnCents(d.amount, paymentRate));
  const document = applicationGuard(p, ctx, receipt);
  const counterpart = applications.map((a, index) => {
    const doc = document(a);
    const account = postedAccount(ctx, ctx.applicationAccounts?.[index]) ?? (doc?.metodoPago === 'PUE'
      ? effectiveAccount(ctx, receipt ? 'clearing:receipt' : 'clearing:payment')
      : trade(ctx, p, !receipt));
    const rate = currencyRate(a.currency, doc?.tipoCambio ?? a.rate);
    const amount = positive(a.applied, 'importe aplicado');
    const nominal = mxnCents(amount, rate);
    let debt = nominal;
    if ('appliedMxn' in a && a.appliedMxn !== undefined) {
      if (a.rate !== rate) fail('Verifica el redondeo de la aplicación en moneda documental.');
      debt = appliedValue(nominal, a.currency, a.appliedMxn);
      rounding += sign * (debt - nominal);
    }
    return line(
      p,
      account,
      -sign * debt,
      a.currency === 'MXN' ? undefined : -sign * amount,
      rate,
      a.currency,
    );
  });
  const rows = [cash, ...counterpart];
  addRounding(p, ctx, rows, rounding);
  const diff = rows.reduce((sum, m) => sum + amountCents(m.cargo) - amountCents(m.abono), 0);
  if (Math.abs(diff - sign * amountCents(d.fx ?? 0)) > 1) {
    fail('La valuación de las aplicaciones y el diferencial cambiario no concilian.');
  }
  if (diff) rows.push(line(p, effectiveAccount(ctx, diff > 0 ? 'role:fx_gain' : 'role:fx_loss'), -diff));
  return rows;
}
