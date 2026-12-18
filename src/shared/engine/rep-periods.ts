import type { CfdiDocument, CfdiRelatedDoc } from '../types/cfdi.types';
import { parseCalendarDate } from '../date-utils';
import { fromCents, toCents } from './invariants-and-math';
import { resolveDrPaidMxnForDiot } from './diot-pago-amounts';

// Un REP puede agrupar pagos de varios meses en una sola póliza.
// Los impuestos disponibles solo a nivel de comprobante se distribuyen
// por monto pagado en MXN, redondeando acumulados para conservar centavos.
export function splitRepPeriods(source: readonly CfdiDocument[]) {
  const dated = new Set<CfdiDocument>();
  const documents = source.flatMap((doc): CfdiDocument[] => {
    if (doc.tipoComprobante !== 'P' || !doc.relatedDocs?.some((dr) => dr.fechaPago)) return [doc];
    const groups = new Map<string, CfdiRelatedDoc[]>();
    const fallback = doc.fechaPago || doc.fecha;
    const month = (date: string) => parseCalendarDate(date).isoDate.slice(0, 7);
    for (const dr of doc.relatedDocs) {
      const key = month(dr.fechaPago || fallback);
      const group = groups.get(key) ?? [];
      group.push(dr);
      groups.set(key, group);
    }
    if (groups.size === 1 && groups.has(month(fallback))) return [doc];
    const tc = doc.moneda !== 'MXN' && doc.tipoCambio > 0 ? doc.tipoCambio : 1;
    const parts = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([, rows]) => ({
      rows, paid: rows.reduce((sum, dr) => sum + Math.max(0, toCents(resolveDrPaidMxnForDiot(dr, doc, tc))), 0)
    }));
    const total = parts.reduce((sum, part) => sum + part.paid, 0);
    if (!total) return [doc];
    let cumulative = 0;
    return parts.map(({ rows, paid }) => {
      const before = cumulative;
      cumulative += paid;
      const share = (amount: number) => {
        const cents = toCents(amount);
        return fromCents(Math.round(cents * (cumulative / total)) - Math.round(cents * (before / total)));
      };
      const tax = doc.taxBreakdown;
      const part = {
        ...doc, fechaPago: rows[0]?.fechaPago || fallback, relatedDocs: rows,
        uuidRelacionado: rows.map((dr) => dr.idDocumento).join(' '),
        subtotal: share(doc.subtotal), total: share(doc.total), descuento: share(doc.descuento),
        ivaTrasladado: share(doc.ivaTrasladado), ivaRetenido: share(doc.ivaRetenido),
        isrRetenido: share(doc.isrRetenido),
        taxBreakdown: tax && {
          ...tax, base16: share(tax.base16), iva16: share(tax.iva16),
          base8: share(tax.base8), iva8: share(tax.iva8), base0: share(tax.base0),
          baseExento: share(tax.baseExento), baseNoObjeto: share(tax.baseNoObjeto ?? 0), ieps: share(tax.ieps)
        }
      };
      dated.add(part);
      return part;
    });
  });
  return { documents, dated };
}
