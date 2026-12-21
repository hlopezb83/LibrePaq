import type { CfdiDocument } from '../types';
import { parseCalendarDate } from '../date-utils';
import { indexPortfolioApplications } from './cxc-cxp-applications';
import type { UsdMonetaryItemInput } from './fiscal.engine';
import { fromCents, toCents } from './invariants-and-math';

// El papel de trabajo y la cartera aplican los mismos pagos por fecha, divisa y factura.
export function openInvoices(cfdis: readonly CfdiDocument[], year: number, period: number) {
  const cutoff = new Date(Date.UTC(year, Math.max(1, Math.min(12, period)), 0)).toISOString().slice(0, 10);
  const { ppdInvoices, cancelledRepTargets, parcialidadesByUuid } = indexPortfolioApplications('', cfdis, cutoff);
  const balances = ppdInvoices.map(doc => {
    const uuid = (doc.uuid || '').trim().toUpperCase();
    const currency = (doc.moneda || 'MXN').toUpperCase();
    let remaining = toCents(doc.total);
    let declared = remaining;
    for (const entry of parcialidadesByUuid.get(uuid) ?? []) {
      remaining -= toCents(currency === 'MXN' ? entry.impPagadoMxn : entry.impPagadoOrig ?? 0);
      if (!cancelledRepTargets.has(uuid) && entry.drCurrency === currency && entry.impSaldoInsolutoDr !== undefined &&
          (entry.drIsValidZero || (currency !== 'MXN' && entry.impSaldoInsolutoDr > 0))) {
        declared = Math.min(declared, toCents(entry.impSaldoInsolutoDr));
      }
    }
    return { doc, cents: Math.min(remaining, declared) };
  });
  return { cutoff, balances };
}

export function resolveOpenUsdPpdCfdis(
  cfdis: readonly CfdiDocument[], ejercicio: number, periodo: number,
  portfolio = openInvoices(cfdis, ejercicio, periodo)
): UsdMonetaryItemInput[] {
  const { balances, cutoff } = portfolio;
  const result: UsdMonetaryItemInput[] = [];
  for (const { doc, cents } of balances) {
    if (doc.moneda?.toUpperCase() === 'USD' && cents > 0) result.push({ ...doc, saldoInsolutoUsd: fromCents(cents) });
  }
  for (const doc of cfdis) {
    if (doc.tipoComprobante === 'E' && doc.metodoPago === 'PPD' && doc.statusSat !== 'CANCELADO' &&
        doc.moneda?.toUpperCase() === 'USD' && !doc.uuidRelacionado && !doc.relatedDocs?.length &&
        parseCalendarDate(doc.fecha).isoDate <= cutoff) result.push({ ...doc, saldoInsolutoUsd: doc.total });
  }
  return result;
}

export function hasUnpaidPpdInvoicesByDirection(
  cfdis: readonly CfdiDocument[], ejercicio: number, periodo: number,
  portfolio = openInvoices(cfdis, ejercicio, periodo)
): { hasUnpaidEmitidos: boolean; hasUnpaidRecibidos: boolean } {
  const { balances } = portfolio;
  return {
    hasUnpaidEmitidos: balances.some(({ doc, cents }) => doc.direction === 'EMITIDO' && cents > 1),
    hasUnpaidRecibidos: balances.some(({ doc, cents }) => doc.direction === 'RECIBIDO' && cents > 1)
  };
}
