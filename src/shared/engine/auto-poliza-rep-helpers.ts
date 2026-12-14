import type { Account, CfdiDocument, PolizaType } from '../types';
import { resolveFiscalAccount } from './auto-poliza-account-resolver';
import { computeRepDocBreakdown } from './auto-poliza-related';
import type { AutoPolizaMovementDraft, AutoPolizaOverrides } from './auto-poliza-types';
import { toCents } from './invariants-and-math';
import { makeDraft, toMxnCents } from './rep-accounting-lines';
export { makeDraft, toMxnCents, resolveRecibidoIsrRetentionAccount, findPendingRetentionAccount, resolvePendingIsrRetentionAccount, resolvePendingIvaRetentionAccount } from './rep-accounting-lines';
import { appendRepRetentions } from './rep-retentions';

export { extractNominaPayrollSplits } from './auto-poliza-nomina-splits';

export function buildPaymentRepMovements(
  cfdi: CfdiDocument,
  accounts: readonly Account[],
  overrides?: AutoPolizaOverrides
): { polizaType: PolizaType; polizaConcept: string; movements: AutoPolizaMovementDraft[] } {
  const esRecibido = cfdi.direction === 'RECIBIDO';
  const ref = `${cfdi.serie}-${cfdi.folio}`;
  const totalCents = toMxnCents(cfdi.total, cfdi);
  const ivaCents = toMxnCents(cfdi.ivaTrasladado, cfdi);
  const breakdown = computeRepDocBreakdown(cfdi, totalCents, ivaCents, overrides);
  const counterpartyCents = breakdown.counterpartyCents;
  const historicalIvaCents = breakdown.totalHistIvaCents;
  const counterOverride = overrides?.counterAccountCode ?? overrides?.bankOrCounterpartyAccountId;
  const opOverride = overrides?.operationAccountCode ?? overrides?.expenseOrIncomeAccountId;

  const accBancos = resolveFiscalAccount(accounts, 'BANCO_PRINCIPAL', counterOverride);
  const movements: AutoPolizaMovementDraft[] = [];

  if (esRecibido) {
    const accProveedores = resolveFiscalAccount(accounts, 'PROVEEDORES_NACIONALES', opOverride);
    const accIvaPagado = resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_PAGADO');
    const accIvaPorAcreditar = resolveFiscalAccount(accounts, 'IVA_PENDIENTE_PAGO');
    const retMovs: AutoPolizaMovementDraft[] = [];
    const ret = appendRepRetentions(cfdi, accounts, retMovs, ref, totalCents, counterpartyCents, breakdown, overrides);
    const ivaRetDeferredCents = Math.min(breakdown.deductiblePayIvaCents, Math.max(0, ret.rawPayIva));
    const ivaImmediateCents = Math.max(0, breakdown.deductiblePayIvaCents - ivaRetDeferredCents);

    movements.push(
      makeDraft(accProveedores, ref, counterpartyCents, 0, `Liquidación a proveedor REP ${ref} - ${cfdi.emisorNombre}`),
      makeDraft(accBancos, ref, 0, totalCents, `Pago bancario REP ${ref}`)
    );
    if (breakdown.deductiblePayIvaCents > 0 || breakdown.deductibleHistIvaCents > 0) {
      if (ivaImmediateCents > 0) {
        movements.push(makeDraft(accIvaPagado, ref, ivaImmediateCents, 0, `IVA Efectivamente Pagado REP ${ref}`));
      }
      if (ivaRetDeferredCents > 0) {
        movements.push(makeDraft(resolveFiscalAccount(accounts, 'IVA_RETENIDO_PENDIENTE_ENTERO'), ref, ivaRetDeferredCents, 0, `IVA Retenido Pendiente de Entero (Art. 5-IV LIVA) REP ${ref}`));
      }
      if (breakdown.deductibleHistIvaCents > 0) {
        movements.push(makeDraft(accIvaPorAcreditar, ref, 0, breakdown.deductibleHistIvaCents, `Reclasificación IVA Pendiente REP ${ref}`));
      }
    }
    movements.push(...retMovs);
    if (overrides?.repFiscalOnly) movements.splice(0, 2);
    const fxDiffCents = overrides?.repFiscalOnly
      ? movements.reduce((sum, m) => sum + toCents(m.cargo) - toCents(m.abono), 0)
      : breakdown.hasForeignDoc
      ? counterpartyCents + breakdown.deductiblePayIvaCents + ret.histIsr + ret.histIva -
        (totalCents + breakdown.deductibleHistIvaCents + ret.payIsr + ret.payIva)
      : 0;
    if (fxDiffCents < 0) {
      movements.push(makeDraft(resolveFiscalAccount(accounts, 'PERDIDA_CAMBIARIA'), ref, Math.abs(fxDiffCents), 0, `Pérdida cambiaria realizada REP ${ref}`));
    } else if (fxDiffCents > 0) {
      movements.push(makeDraft(resolveFiscalAccount(accounts, 'UTILIDAD_CAMBIARIA'), ref, 0, fxDiffCents, `Utilidad cambiaria realizada REP ${ref}`));
    }
    return {
      polizaType: overrides?.polizaType ?? 'EGRESO',
      polizaConcept: `Complemento de Pago ${ref} - ${cfdi.emisorNombre}`,
      movements
    };
  }

  const accClientes = resolveFiscalAccount(accounts, 'CLIENTES_NACIONALES', opOverride);
  const accIvaTrasCobrado = resolveFiscalAccount(accounts, 'IVA_TRASLADADO_COBRADO');
  const accIvaTrasNoCobrado = resolveFiscalAccount(accounts, 'IVA_TRASLADADO_NO_COBRADO');

  movements.push(
    makeDraft(accBancos, ref, totalCents, 0, `Cobro REP ${ref} - ${cfdi.receptorNombre}`),
    makeDraft(accClientes, ref, 0, counterpartyCents, `Liquidación factura PPD (${cfdi.uuidRelacionado || ref})`)
  );
  if (ivaCents > 0) {
    movements.push(
      makeDraft(accIvaTrasNoCobrado, ref, historicalIvaCents, 0, `Cancelación IVA Pendiente por cobro REP ${ref}`),
      makeDraft(accIvaTrasCobrado, ref, 0, ivaCents, `IVA Efectivamente Cobrado REP ${ref}`)
    );
  }
  const ret = appendRepRetentions(cfdi, accounts, movements, ref, totalCents, counterpartyCents, breakdown, overrides);
  if (overrides?.repFiscalOnly) movements.splice(0, 2);
  const fxDiffCents = overrides?.repFiscalOnly
    ? movements.reduce((sum, m) => sum + toCents(m.cargo) - toCents(m.abono), 0)
    : breakdown.hasForeignDoc
    ? totalCents + historicalIvaCents + ret.payIsr + ret.payIva - (counterpartyCents + ivaCents + ret.histIsr + ret.histIva)
    : 0;
  if (fxDiffCents > 0) {
    movements.push(makeDraft(resolveFiscalAccount(accounts, 'UTILIDAD_CAMBIARIA'), ref, 0, fxDiffCents, `Utilidad cambiaria realizada REP ${ref}`));
  } else if (fxDiffCents < 0) {
    movements.push(makeDraft(resolveFiscalAccount(accounts, 'PERDIDA_CAMBIARIA'), ref, Math.abs(fxDiffCents), 0, `Pérdida cambiaria realizada REP ${ref}`));
  }
  return {
    polizaType: overrides?.polizaType ?? 'INGRESO',
    polizaConcept: `Complemento de Pago ${ref} - ${cfdi.receptorNombre}`,
    movements
  };
}
