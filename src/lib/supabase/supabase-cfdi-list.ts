import type { GetCfdisOptions } from './supabase-cfdi';
import { supabase, getRequiredSupabase } from '../supabase';
import { parseCalendarDate } from '../../shared/date-utils';
import { extractCfdiFechaPago } from '../../shared/xml-utils';
import type { CfdiDocument } from '../../shared/types';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { markReversedForeign } from '../librecarga/vigencia';
import { fetchCfdiPolizaLookup, mapSupabaseCfdi } from './supabase-cfdi-mappers';

const CDMX_PERIOD_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit' });

/** Resuelve (ejercicio, periodo) efectivo de un CFDI: fecha_pago para P/N, o fecha en America/Mexico_City. */
export function resolveCfdiEffectivePeriod(parsed: {
  tipoComprobante?: string | null;
  fechaPago?: string | null;
  fecha?: string | null;
}): { ejercicio: number; periodo: number } | null {
  const tipo = String(parsed.tipoComprobante || '').trim().toUpperCase();
  if ((tipo === 'P' || tipo === 'N') && /^\d{4}-\d{2}-\d{2}/.test((parsed.fechaPago ?? '').trim())) {
    const p = parseCalendarDate(parsed.fechaPago);
    return { ejercicio: p.year, periodo: p.month };
  }
  const clean = (parsed.fecha ?? '').trim();
  if (!clean) return null;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(clean) && !/T00:00:00(?:\.0+)?Z$/i.test(clean)) {
    const d = new Date(clean);
    if (!Number.isNaN(d.getTime())) {
      const [y, m] = CDMX_PERIOD_FMT.format(d).split('-').map(Number);
      if (y && m && m >= 1 && m <= 12) return { ejercicio: y, periodo: m };
    }
  }
  const p = parseCalendarDate(clean);
  return { ejercicio: p.year, periodo: p.month };
}


function buildCfdiPeriodOrFilter(opts?: GetCfdisOptions): string | null {
  if (opts?.ejercicio === undefined) return null;
  const y = opts.ejercicio;
  const p = opts.periodo !== undefined && opts.periodo >= 1 && opts.periodo <= 12 ? opts.periodo : null;
  const startIso = new Date(Date.UTC(y, p ? p - 1 : 0, 1) - 86_400_000).toISOString();
  const endIso = new Date(Date.UTC(p ? y : y + 1, p ? p : 0, 1) + 86_400_000).toISOString();
  const pagoPrefix = p ? `${y}-${String(p).padStart(2, '0')}%` : `${y}-%`;
  return `and(fecha.gte.${startIso},fecha.lte.${endIso}),fecha_pago.like.${pagoPrefix}`;
}

function matchesCfdiPeriodOpts(row: Record<string, unknown>, opts?: GetCfdisOptions): boolean {
  if (opts?.ejercicio === undefined) return true;
  const fechaPago =
    (typeof row.fecha_pago === 'string' && row.fecha_pago
      ? row.fecha_pago
      : extractCfdiFechaPago(row.xml_raw, row.tipo_comprobante)) ?? null;
  const eff = resolveCfdiEffectivePeriod({
    tipoComprobante: String(row.tipo_comprobante || ''),
    fechaPago,
    fecha: typeof row.fecha === 'string' ? row.fecha : String(row.fecha ?? '')
  });
  if (!eff || eff.ejercicio !== opts.ejercicio) return false;
  if (opts.periodo !== undefined && opts.periodo >= 1 && opts.periodo <= 12) {
    return eff.periodo === opts.periodo;
  }
  return true;
}

export const cfdiList = {
  async getCfdis(companyId: string, opts?: GetCfdisOptions): Promise<CfdiDocument[]> {
    if (!supabase) return [];
    try {
      const periodFilter = buildCfdiPeriodOrFilter(opts);
      const client = getRequiredSupabase();
      const rawRows: Array<Record<string, unknown>> = opts?.includeXml
        ? await fetchAllRows(async (from, to) => {
            let q = client.from('cfdi_documents').select('*').eq('company_id', companyId);
            if (periodFilter) q = q.or(periodFilter);
            return q.order('fecha', { ascending: false }).order('id', { ascending: true }).range(from, to);
          })
        : await fetchAllRows(async (from, to) => {
            let q = client.from('cfdi_documents').select('id, company_id, uuid, fecha, fecha_pago, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, uuid_relacionado, status_sat, validacion_efos, es_cancelable, estatus_cancelacion, poliza_id, deductible_pct, is_foreign_no_cfdi, tax_breakdown, related_docs, exportacion, informacion_global, carta_porte, tipo_cambio_invalido').eq('company_id', companyId);
            if (periodFilter) q = q.or(periodFilter);
            return q.order('fecha', { ascending: false }).order('id', { ascending: true }).range(from, to);
          });
      const rows: Array<Record<string, unknown>> = rawRows.map((r) => ({ ...r }));
      if (opts?.includeXml !== false) {
        const idsToHydrate = rows
          .filter((r) => !r.xml_raw && r.id && (r.tipo_comprobante === 'N' || (r.tipo_comprobante === 'P' && !r.fecha_pago)))
          .map((r) => String(r.id));
        if (idsToHydrate.length > 0) {
          const xmlById = new Map<string, string>();
          for (const idChunk of chunkArray(idsToHydrate, 100)) {
            const { data: xmlRows } = await client.from('cfdi_documents').select('id, xml_raw').in('id', idChunk);
            for (const xr of xmlRows || []) {
              if (xr.xml_raw) xmlById.set(String(xr.id), xr.xml_raw);
            }
          }
          for (const r of rows) {
            const hydratedXml = xmlById.get(String(r.id));
            if (hydratedXml) r.xml_raw = hydratedXml;
          }
        }
      }
      const filteredRows = opts?.ejercicio !== undefined ? rows.filter((r) => matchesCfdiPeriodOpts(r, opts)) : rows;
      const polizaLookup = await fetchCfdiPolizaLookup(filteredRows);
      const docs = filteredRows.map((r) => mapSupabaseCfdi(r, polizaLookup));
      return await markReversedForeign(client, companyId, docs);
    } catch (error) {
      console.error('[Supabase] Error al consultar CFDIs:', error);
      throw error instanceof Error ? error : new Error(String(error));
    }
  },

  async getCfdiXml(cfdiId: string): Promise<string> {
    if (!supabase) return '';
    const { data, error } = await supabase
      .from('cfdi_documents')
      .select('xml_raw')
      .eq('id', cfdiId)
      .maybeSingle();
    if (error || !data) throw new Error('XML no encontrado');
    return (data as { xml_raw?: string }).xml_raw || '';
  },
};
