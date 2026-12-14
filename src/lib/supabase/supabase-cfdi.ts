import { supabase, getRequiredSupabase } from '../supabase';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import type { ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import { parseCalendarDate, getTodayLocalIso } from '../../shared/date-utils';
import { isCfdiBelongingToCompany, extractCfdiFechaPago } from '../../shared/xml-utils';
import type { CfdiDocument, Poliza } from '../../shared/types';
import { assertSupabasePeriodOpen } from './supabase-polizas';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { markReversedForeign } from '../librecarga/vigencia';
import { buildParsedCfdiInsertRow, fetchCfdiPolizaLookup, insertForeignNoCfdiWithClient, mapSupabaseCfdi } from './supabase-cfdi-mappers';
import { runSupabaseAutoPolizaFromCfdi, type AutoPolizaBatchContext, type AutoPolizaClientOptions } from './supabase-cfdi-poliza';
import { runSupabaseBatchAutoPoliza } from './supabase-cfdi-poliza-batch';

export { mapSupabaseCfdi };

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

export type GetCfdisOptions = { ejercicio?: number; periodo?: number; includeXml?: boolean };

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

export const supabaseCfdi = {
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

  async uploadCfdi(
    payload:
      | {
          companyId: string; xmlRaw?: string; tipoComprobante?: 'I' | 'E' | 'P' | 'N'; direction?: 'EMITIDO' | 'RECIBIDO';
          counterpartyRfc?: string; counterpartyName?: string; conceptoPrincipal?: string; subtotal?: number;
          isrRetenido?: number; ivaRetenido?: number; metodoPago?: 'PUE' | 'PPD'; uuidRelacionado?: string | null;
          fecha?: string; isForeignNoCfdi?: false;
        }
      | ForeignNoCfdiPayload
  ): Promise<CfdiDocument> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data: comp } = await supabase
      .from('companies')
      .select('rfc, name')
      .eq('id', payload.companyId)
      .maybeSingle();
    const companyRfc = (comp?.rfc || '').toUpperCase();

    if ('isForeignNoCfdi' in payload && payload.isForeignNoCfdi) {
      return insertForeignNoCfdiWithClient(supabase, payload, {
        rfc: companyRfc,
        name: comp?.name || 'Mi Empresa'
      });
    }

    const xmlString = payload.xmlRaw || '';
    const parsed = xmlString ? parseCfdiXmlString(xmlString, { requireStamp: true }) : null;
    const uuid = (parsed?.uuid || crypto.randomUUID()).toUpperCase();

    const { data: existingDup, error: dupErr } = await supabase
      .from('cfdi_documents')
      .select('id')
      .eq('company_id', payload.companyId)
      .eq('uuid', uuid)
      .maybeSingle();
    if (dupErr) throw new Error(dupErr.message);
    if (existingDup) {
      throw new Error(`DUPLICATE_CFDI: El comprobante con UUID ${uuid} ya existe en la Bóveda ADD.`);
    }

    const id = `cfdi_${crypto.randomUUID().slice(0, 12)}`;
    if (parsed && companyRfc && !isCfdiBelongingToCompany(parsed, companyRfc)) {
      throw new Error(
        `CFDI_RFC_MISMATCH: El comprobante ${uuid} (${parsed.emisorRfc} → ${parsed.receptorRfc}) no pertenece al RFC de esta empresa (${companyRfc}).`
      );
    }
    const effPeriod = resolveCfdiEffectivePeriod({
      tipoComprobante: parsed?.tipoComprobante || payload.tipoComprobante || 'I',
      fechaPago: parsed?.fechaPago ?? null,
      fecha: parsed?.fecha || payload.fecha || getTodayLocalIso()
    });
    if (effPeriod) await assertSupabasePeriodOpen(payload.companyId, effPeriod.ejercicio, effPeriod.periodo);
    const direction: 'EMITIDO' | 'RECIBIDO' =
      parsed && companyRfc
        ? parsed.emisorRfc.toUpperCase() === companyRfc
          ? 'EMITIDO'
          : 'RECIBIDO'
        : payload.direction || 'EMITIDO';
    const simSub = payload.subtotal || 0;
    const simIva = Math.round(simSub * 16) / 100;
    const simTotal = Math.max(
      0,
      Math.round((simSub + simIva - (payload.isrRetenido || 0) - (payload.ivaRetenido || 0)) * 100) / 100
    );

    const { data, error } = await supabase
      .from('cfdi_documents')
      .insert({
        id, company_id: payload.companyId, uuid,
        fecha: parsed?.fecha || payload.fecha || getTodayLocalIso(), fecha_pago: parsed?.fechaPago ?? null,
        tipo_comprobante: parsed?.tipoComprobante || payload.tipoComprobante || 'I', direction,
        serie: parsed?.serie || '', folio: parsed?.folio || '',
        emisor_rfc: parsed?.emisorRfc || (direction === 'EMITIDO' ? companyRfc || 'XAXX010101000' : payload.counterpartyRfc || 'XAXX010101000'),
        emisor_nombre: parsed?.emisorNombre || 'Empresa Emisora',
        receptor_rfc: parsed?.receptorRfc || (direction === 'RECIBIDO' ? companyRfc || 'XAXX010101000' : payload.counterpartyRfc || 'XAXX010101000'),
        receptor_nombre: parsed?.receptorNombre || payload.counterpartyName || 'Cliente General',
        concepto_principal: parsed?.conceptoPrincipal || payload.conceptoPrincipal || 'Factura general',
        clave_prod_serv: parsed?.claveProdServ || '01010101', moneda: parsed?.moneda || 'MXN',
        tipo_cambio: parsed?.tipoCambio || 1, subtotal: parsed?.subtotal ?? simSub,
        descuento: parsed?.descuento || 0, iva_trasladado: parsed?.ivaTrasladado ?? simIva,
        isr_retenido: parsed?.isrRetenido ?? (payload.isrRetenido || 0),
        iva_retenido: parsed?.ivaRetenido ?? (payload.ivaRetenido || 0),
        total: parsed?.total ?? simTotal, metodo_pago: parsed?.metodoPago || payload.metodoPago || 'PUE',
        forma_pago: parsed?.formaPago || '03', uso_cfdi: parsed?.usoCfdi || 'G03',
        uuid_relacionado: parsed?.uuidRelacionado || payload.uuidRelacionado || null,
        status_sat: 'VIGENTE', tax_breakdown: parsed?.taxBreakdown ?? null,
        related_docs: parsed?.relatedDocs ?? null, exportacion: parsed?.exportacion ?? null,
        informacion_global: parsed?.informacionGlobal ?? null, carta_porte: parsed?.cartaPorte ?? null,
        tipo_cambio_invalido: Boolean(parsed?.tipoCambioInvalido), xml_raw: xmlString
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return mapSupabaseCfdi(data);
  },

  async batchUploadCfdiXmls(companyId: string, xmlList: string[]): Promise<{
    uploaded: CfdiDocument[]; skippedDuplicates: number; skippedLocked: number; rejectedForeign: number; rejectedErrors: string[];
  }> {
    if (!supabase) return { uploaded: [], skippedDuplicates: 0, skippedLocked: 0, rejectedForeign: 0, rejectedErrors: [] };
    const uploaded: CfdiDocument[] = [];
    let skippedDuplicates = 0;
    let skippedLocked = 0;
    let rejectedForeign = 0;
    const rejectedErrors: string[] = [];

    const { data: comp } = await supabase.from('companies').select('rfc').eq('id', companyId).maybeSingle();
    const companyRfc = (comp?.rfc || '').toUpperCase();

    const parsedItems: { parsed: ReturnType<typeof parseCfdiXmlString>; xmlRaw: string }[] = [];
    for (const xmlRaw of xmlList) {
      try {
        const parsed = parseCfdiXmlString(xmlRaw, { requireStamp: true });
        if (!parsed?.uuid) continue;
        if (companyRfc && !isCfdiBelongingToCompany(parsed, companyRfc)) {
          rejectedForeign += 1;
          rejectedErrors.push(`RFC ajeno (${parsed.emisorRfc} → ${parsed.receptorRfc}) para UUID ${parsed.uuid}`);
          continue;
        }
        parsedItems.push({ parsed, xmlRaw });
      } catch (err) {
        rejectedErrors.push(err instanceof Error ? err.message : String(err));
      }
    }
    if (parsedItems.length === 0) {
      return { uploaded: [], skippedDuplicates: 0, skippedLocked: 0, rejectedForeign, rejectedErrors };
    }

    const uuids = Array.from(new Set(parsedItems.map((p) => p.parsed.uuid)));
    const existingSet = new Set<string>();
    for (const uuidChunk of chunkArray(uuids, 150)) {
      const { data: existingRows, error: exErr } = await supabase
        .from('cfdi_documents').select('uuid').eq('company_id', companyId).in('uuid', uuidChunk);
      if (exErr) throw new Error(exErr.message);
      for (const r of (existingRows || []) as Array<{ uuid: string }>) existingSet.add(r.uuid);
    }
    const { data: lockRows, error: lockErr } = await supabase
      .from('period_locks').select('ejercicio, periodo').eq('company_id', companyId).eq('is_locked', true);
    if (lockErr) throw new Error(lockErr.message);
    const lockedPeriods = new Set<string>(
      ((lockRows || []) as Array<{ ejercicio: number; periodo: number }>).map((r) => `${Number(r.ejercicio)}-${Number(r.periodo)}`)
    );

    const toInsert = [];

    for (const item of parsedItems) {
      const { parsed, xmlRaw } = item;
      if (existingSet.has(parsed.uuid)) {
        skippedDuplicates += 1;
        continue;
      }
      const effPeriod = resolveCfdiEffectivePeriod(parsed);
      if (effPeriod && lockedPeriods.has(`${effPeriod.ejercicio}-${effPeriod.periodo}`)) {
        skippedLocked += 1;
        continue;
      }
      existingSet.add(parsed.uuid);
      const direction = (companyRfc && parsed.emisorRfc.toUpperCase() === companyRfc) ? 'EMITIDO' : 'RECIBIDO';
      const id = `cfdi_${crypto.randomUUID().slice(0, 12)}`;
      toInsert.push(buildParsedCfdiInsertRow(id, companyId, parsed, direction, xmlRaw));
    }

    for (const insertChunk of chunkArray(toInsert, 100)) {
      const { data: insertedRows, error } = await supabase
        .from('cfdi_documents')
        .upsert(insertChunk, { onConflict: 'company_id,uuid', ignoreDuplicates: true })
        .select();
      if (error) throw new Error(error.message);
      const rows = insertedRows ?? [];
      if (rows.length < insertChunk.length) {
        skippedDuplicates += insertChunk.length - rows.length;
      }
      if (rows.length > 0) {
        uploaded.push(...rows.map((r) => mapSupabaseCfdi(r)));
      }
    }

    return { uploaded, skippedDuplicates, skippedLocked, rejectedForeign, rejectedErrors };
  },

  async autoPolizaFromCfdi(
    cfdiId: string,
    options?: AutoPolizaClientOptions,
    batchContext?: AutoPolizaBatchContext
  ): Promise<Poliza> {
    return runSupabaseAutoPolizaFromCfdi(cfdiId, options, batchContext);
  },

  async batchAutoPolizaFromCfdis(
    cfdiIds: string[], options?: AutoPolizaClientOptions, onProgress?: (current: number, total: number) => void
  ): Promise<{ createdPolizas: Poliza[]; count: number; failedCount: number; errors: Array<{ cfdiId: string; uuid?: string; error: string }> }> {
    return runSupabaseBatchAutoPoliza(cfdiIds, options, onProgress);
  },

  async deleteCfdi(cfdiId: string): Promise<{ deleted: boolean }> {
    if (!supabase) return { deleted: false };
    const { data: cfdiRow } = await supabase
      .from('cfdi_documents')
      .select('company_id, fecha, fecha_pago, tipo_comprobante, poliza_id')
      .eq('id', cfdiId)
      .maybeSingle();

    if (cfdiRow) {
      if (cfdiRow.poliza_id) {
        throw new Error('No se puede eliminar un CFDI asociado a una póliza contable activa');
      }
      const effectiveDate =
        (cfdiRow.tipo_comprobante === 'P' || cfdiRow.tipo_comprobante === 'N') && cfdiRow.fecha_pago
          ? String(cfdiRow.fecha_pago)
          : String(cfdiRow.fecha);
      const { year, month: period } = parseCalendarDate(effectiveDate);
      await assertSupabasePeriodOpen(String(cfdiRow.company_id), year, period);
    }

    const { error } = await supabase.from('cfdi_documents').delete().eq('id', cfdiId);
    if (error) throw new Error(error.message);
    return { deleted: true };
  }
};
