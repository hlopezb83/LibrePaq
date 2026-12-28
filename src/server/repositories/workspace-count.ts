import { db } from '../connection';
import { resolveCfdiPaymentDate } from '../../shared/xml-utils';
import { pendingInPeriod, type MetricName } from '../../shared/workspace-count';
import { repSustitutos } from './rep-sustitutos';

// El semáforo cubre toda la historia de la empresa y sigue su criterio propio.
export function monitorCounts(company: string) {
  const result = db.query<{total: number; pending: number}, [string, string]>(`
    SELECT count(*) total, count(*) FILTER(WHERE nullif(poliza_id,'') IS NULL AND
      id NOT IN (SELECT value FROM json_each(?)) AND
      coalesce(status_sat,'VIGENTE')<>'CANCELADO' AND tipo_comprobante<>'T'
      AND NOT(tipo_comprobante='N' AND direction='RECIBIDO') AND coalesce(tipo_cambio_invalido,0)=0
      AND (round(total,2)>0 OR round(subtotal,2)>CASE WHEN tipo_comprobante='P' THEN 0 ELSE round(coalesce(descuento,0),2) END)) pending
    FROM cfdi_documents WHERE company_id=?`).get(JSON.stringify([...repSustitutos(company).keys()]), company);
  return result;
}

export function workspaceCount(company: string, metric: MetricName, year: number, month: number, account: string) {
  if (metric === 'pending') {
    const period = year + '-' + String(month).padStart(2, '0');
    const replacements = repSustitutos(company);
    const rows = db.query<Parameters<typeof pendingInPeriod>[0] & { id: string; xml_raw?: string }, [string]>(`
      SELECT id, tipo_comprobante tipoComprobante, direction,status_sat statusSat,poliza_id polizaId,fecha,
        fecha_pago fechaPago, total,subtotal,descuento,tipo_cambio_invalido tipoCambioInvalido,
        CASE WHEN tipo_comprobante IN ('P','N') AND trim(coalesce(fecha_pago,''))='' THEN xml_raw END xml_raw
      FROM cfdi_documents WHERE company_id=? AND poliza_id IS NULL`).iterate(company);
    let count = 0;
    for (const row of rows) {
      if (replacements.has(row.id)) continue;
      if (row.xml_raw) row.fechaPago = resolveCfdiPaymentDate({ tipo_comprobante: row.tipoComprobante, xml_raw: row.xml_raw });
      if (pendingInPeriod(row, period)) count++;
    }
    return count;
  }
  const query = {
    bank: "bank_statement_lines WHERE company_id=? AND (?='' OR account_id=?) AND nullif(matched_movement_id,'') IS NULL AND (ejercicio,periodo)<=(?,?)",
    accounts: 'accounts WHERE company_id=?', documents: 'cfdi_documents WHERE company_id=?', journals: 'polizas WHERE company_id=?'
  }[metric];
  const parameters = metric === 'bank' ? [company, account, account, year, month] : [company];
  return db.query<{ n: number }, (string | number)[]>('SELECT count(*) n FROM ' + query).get(...parameters)?.n ?? 0;
}
