import type { Company } from '../../shared/types';
import { accumulateCompanyCfdisForMonitor } from '../../shared/engine/despacho-monitor-cfdi.helper';
import type { getRequiredSupabase } from '../supabase';
import { readRows, readRowId } from './validated-rows';

// Mantener sólo los acumulados por cliente y el bloque en curso. El identificador
// es único y el cursor evita volver a recorrer el inicio en cada página.
export async function monitorBatches(
  client: ReturnType<typeof getRequiredSupabase>, companies: readonly Company[], minYear: number, includeHistory = false
) {
  const ids = companies.map(c => c.id);
  const summarize = (c: Company, rows: Record<string, unknown>[], prev?: ReturnType<typeof accumulateCompanyCfdisForMonitor>) =>
    accumulateCompanyCfdisForMonitor(rows, c.id, c.currentYear || 2026, c.currentPeriod || 10,
      c.regimenFiscal.startsWith('626') || c.rfc.trim().length === 13, prev);
  const totals = new Map(companies.map(c => [c.id, summarize(c, [])]));
  const firms = new Map(companies.map(c => [c.id, c]));
  let cursor = '';
  for (;;) {
    let query = client.from('cfdi_documents')
      .select('id, company_id, fecha, fecha_pago, tipo_comprobante, direction, metodo_pago, status_sat, validacion_efos, poliza_id, total, iva_trasladado, isr_retenido, iva_retenido, subtotal, descuento, moneda, tipo_cambio, tipo_cambio_invalido, related_docs, tax_breakdown')
      .in('company_id', ids);
    const start = `${minYear - 1}-12-01`;
    // Sin el resumen, los pendientes y las alertas abarcan también ejercicios anteriores.
    query = includeHistory
      ? query.or(`fecha.gte.${start},poliza_id.is.null,validacion_efos.ilike.*PRESUNTO*,validacion_efos.ilike.*DEFINITIVO*`)
      : query.gte('fecha', start);
    if (cursor) query = query.gt('id', cursor);
    const { data, error } = await query.order('id', { ascending: true }).range(0, 999);
    if (error) throw Error('No se pudo calcular el monitor del despacho. ' + error.message);
    const rows = readRows(data);
    const groups = new Map<string, Record<string, unknown>[]>();
    for (const row of rows) {
      const id = readRowId(row.company_id);
      if (!firms.has(id)) throw Error('El monitor recibió otra empresa.');
      const batch = groups.get(id) ?? [];
      batch.push(row);
      groups.set(id, batch);
    }
    for (const [id, batch] of groups) totals.set(id, summarize(firms.get(id)!, batch, totals.get(id)));
    if (rows.length < 1000) return totals;
    const next = readRowId(rows.at(-1)?.id);
    if (next === cursor) throw Error('La consulta del monitor no avanzó.');
    cursor = next;
  }
}
