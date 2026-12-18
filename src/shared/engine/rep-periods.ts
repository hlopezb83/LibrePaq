import type { CfdiDocument, CfdiRelatedDoc } from '../types/cfdi.types';
import { parseCalendarDate } from '../date-utils';
import { fromCents, toCents } from './invariants-and-math';
import { resolveDrPaidMxnForDiot } from './diot-pago-amounts';

// Un REP puede agrupar pagos de varios meses en una sola póliza.
// Los impuestos disponibles solo a nivel de comprobante se distribuyen
// por monto pagado en MXN, redondeando acumulados para conservar centavos.
export function splitRepPeriods(source: readonly CfdiDocument[], byInvoice = false) {
  const dated = new Set<CfdiDocument>();
  const documents = source.flatMap((doc): CfdiDocument[] => {
    if (doc.tipoComprobante !== 'P' || !doc.relatedDocs?.length || (!byInvoice && !doc.relatedDocs.some((dr) => dr.fechaPago))) return [doc];
    const groups = new Map<string, CfdiRelatedDoc[]>();
    const fallback = doc.fechaPago || doc.fecha;
    const month = (date: string) => parseCalendarDate(date).isoDate.slice(0, 7);
    for (const dr of doc.relatedDocs) {
      const key = byInvoice ? dr.idDocumento : month(dr.fechaPago || fallback);
      const group = groups.get(key) ?? [];
      group.push(dr);
      groups.set(key, group);
    }
    if (groups.size === 1 && (byInvoice || groups.has(month(fallback)))) return [doc];
    const tc = doc.moneda !== 'MXN' && doc.tipoCambio > 0 ? doc.tipoCambio : 1;
    const parts = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([, rows]) => ({
      rows, paid: rows.reduce((sum, dr) => sum + Math.max(0, toCents(resolveDrPaidMxnForDiot(dr, doc, tc))), 0)
    }));
    const total = parts.reduce((sum, part) => sum + part.paid, 0);
    if (!total) return [doc];
    // Conservar cada rubro explícito cuando concilia con Totales. Solo los
    // importes sin distribución comprobable se prorratean por monto pagado.
    type TaxKey = Exclude<keyof NonNullable<CfdiRelatedDoc['impuestosPago']>, 'hasExplicit'>;
    const totals = new Map<TaxKey, number>();
    const amounts = parts.map(({ rows }) => {
      const sums = new Map<TaxKey, number>();
      for (const row of rows) {
        const tax = row.impuestosPago;
        if (!tax) continue;
        for (const key of ['base16','iva16','base8','iva8','base0','baseExento','ieps','isrRet','ivaRet'] as const) {
          sums.set(key, (sums.get(key) ?? 0) + tax[key]);
          totals.set(key, (totals.get(key) ?? 0) + tax[key]);
        }
      }
      return sums;
    });
    const running = new Map<TaxKey, number>();
    let cumulative = 0;
    return parts.map(({ rows, paid }, index) => {
      const before = cumulative;
      cumulative += paid;
      const share = (amount: number) => {
        const cents = toCents(amount);
        return fromCents(Math.round(cents * (cumulative / total)) - Math.round(cents * (before / total)));
      };
      const portion = (key: TaxKey, value: number) => {
        const explicit = totals.get(key);
        if (explicit === undefined || toCents(explicit) !== toCents(value)) return share(value);
        const current = amounts[index]?.get(key) ?? 0;
        const before = running.get(key) ?? 0;
        running.set(key, before + current);
        return fromCents(toCents(before + current) - toCents(before));
      };
      const tax = doc.taxBreakdown;
      const breakdown = tax && {
        ...tax, base16: portion('base16', tax.base16), iva16: portion('iva16', tax.iva16),
        base8: portion('base8', tax.base8), iva8: portion('iva8', tax.iva8),
        base0: portion('base0', tax.base0), baseExento: portion('baseExento', tax.baseExento),
        baseNoObjeto: share(tax.baseNoObjeto ?? 0), ieps: portion('ieps', tax.ieps)
      };
      const base = (t: NonNullable<typeof tax>) => t.base16 + t.base8 + t.base0 + t.baseExento + (t.baseNoObjeto ?? 0);
      const part = {
        ...doc, fechaPago: rows[0]?.fechaPago || fallback, relatedDocs: rows,
        uuidRelacionado: rows.map((dr) => dr.idDocumento).join(' '),
        subtotal: tax && breakdown && toCents(base(tax)) === toCents(doc.subtotal)
          ? fromCents(toCents(base(breakdown))) : share(doc.subtotal),
        total: share(doc.total), descuento: share(doc.descuento),
        ivaTrasladado: tax && breakdown && toCents(tax.iva16 + tax.iva8) === toCents(doc.ivaTrasladado)
          ? fromCents(toCents(breakdown.iva16 + breakdown.iva8)) : share(doc.ivaTrasladado),
        ivaRetenido: portion('ivaRet', doc.ivaRetenido), isrRetenido: portion('isrRet', doc.isrRetenido),
        taxBreakdown: breakdown
      };
      dated.add(part);
      return part;
    });
  });
  return { documents, dated };
}
