import { db } from '../connection';
import { getCfdiDocuments } from './cfdi-documents';
import { repSustitutos } from './rep-sustitutos';
import { computeCfdiTotals, filterCfdis, getCfdiEffectivePeriodDate, isCfdiPendingForPoliza } from '../../lib/services/cfdi-filter';
import type { VaultIndex, VaultQuery } from '../../shared/vault-query';
import type { VaultDocument } from '../../lib/services/cfdi-filter';
import { resolveCfdiPaymentDate } from '../../shared/xml-utils';

type VaultRow = VaultDocument & { xml_raw?: string; invalid: number; imported: number };

// Una sola lectura. SQLite mantiene el orden, el acumulador solo conserva identificadores.
export function readVaultIndex(company: string, f: VaultQuery): VaultIndex {
  const year = String(f.year);
  const period = year + '-' + String(f.month).padStart(2, '0');
  const dir = f.dir === 'asc' ? 'ASC' : 'DESC';
  const order = f.sort === 'total' ? 'total ' + dir + ',fecha DESC' : 'fecha ' + (f.sort ? dir : 'DESC');
  const all = !f.search.trim() && [f.tab, f.kind, f.method, f.payment, f.status].every(v => v === 'ALL');
  const text = f.search.trim() ? `serie, folio, emisor_rfc emisorRfc, emisor_nombre emisorNombre,
    receptor_rfc receptorRfc, receptor_nombre receptorNombre, concepto_principal conceptoPrincipal,` : '';
  const query = db.query<VaultRow, [string, string]>(`
    SELECT id,uuid,fecha,fecha_pago fechaPago,tipo_comprobante tipoComprobante,direction,${text}
      moneda,tipo_cambio tipoCambio,subtotal,descuento,iva_trasladado ivaTrasladado,
      isr_retenido isrRetenido,iva_retenido ivaRetenido,total,metodo_pago metodoPago,forma_pago formaPago,
      status_sat statusSat,poliza_id polizaId,tipo_cambio_invalido invalid,is_foreign_no_cfdi imported,
      CASE WHEN tipo_comprobante IN ('P','N') AND trim(coalesce(fecha_pago,''))='' THEN xml_raw END xml_raw
    FROM cfdi_documents WHERE company_id=? AND (substr(fecha,1,4)=? OR tipo_comprobante IN ('P','N'))
    ORDER BY ${order},id ASC`);
  const result: VaultIndex = {
    month: 0, year: 0, issued: 0, received: 0, invalid: 0, pending: [], ids: [], cancelled: [],
    totals: { subtotal: 0, iva: 0, retenciones: 0, total: 0 }
  };
  // Para una empresa de hasta dos bloques, una sola lectura basta para el índice y la primera página.
  const small = !f.sort && !db.query<{ id: string }, [string]>(
    'SELECT id FROM cfdi_documents WHERE company_id=? LIMIT 1 OFFSET 200'
  ).get(company);
  if (small) result.first = [];
  const replacements = small ? undefined : repSustitutos(company);
  function* matches() {
    const rows = small ? getCfdiDocuments(company, { vaultOrder: true }) : query.all(company, year);
    for (const doc of rows) {
      if ('invalid' in doc) {
        if (doc.tipoComprobante === 'P') doc.repSustituto = replacements?.get(doc.id);
        doc.tipoCambioInvalido = Boolean(doc.invalid);
        doc.isForeignNoCfdi = Boolean(doc.imported);
        if (doc.tipoComprobante === 'P' || doc.tipoComprobante === 'N') {
          doc.fechaPago = resolveCfdiPaymentDate({ tipo_comprobante: doc.tipoComprobante, fecha_pago: doc.fechaPago, xml_raw: doc.xml_raw });
        }
      }
      const date = getCfdiEffectivePeriodDate(doc);
      if (!date.startsWith(year)) continue;
      result.year++;
      if (date.startsWith(period)) result.month++;
      else if (f.scope !== 'ALL') continue;
      if (doc.direction === 'EMITIDO') result.issued++;
      else result.received++;
      if (doc.tipoCambioInvalido) result.invalid++;
      if (isCfdiPendingForPoliza(doc)) result.pending.push(doc.id);
      if (doc.statusSat === 'CANCELADO' && doc.polizaId) {
        result.cancelled.push({ id: doc.id, uuid: doc.uuid, polizaId: doc.polizaId });
      }
      if (all || filterCfdis([doc], f.tab, f.kind, f.search, f.scope, period, f.method, f.status, f.payment).length) {
        if (!('invalid' in doc) && result.ids.length < 100) result.first?.push(doc);
        result.ids.push(doc.id);
        yield doc;
      }
    }
  }
  result.totals = computeCfdiTotals(matches());
  return result;
}
