import { chunkArray } from '../../shared/array-utils';
import { parseCalendarDate } from '../../shared/date-utils';
import type { SatAnexo24Options, SatXmlType } from '../../shared/sat-anexo24';
import type { CfdiDocument, FinancialStatementsResponse, Poliza, SatCfdiStatusCheckResult } from '../../shared/types';
import type { AutoPolizaOptionsPayload, GetCfdisOptions, UploadCfdiPayload } from '../data-client.types';
import { buildPeriodQuery, fetchWithTimeout, handleResponse } from './api-helpers';
import { polizasApi } from './polizas.api';

/** `allowEfos69B` solo viaja como `true` (confirmación explícita); nunca se envía `false`/indefinido. */
function stripFalseEfosFlag<T extends { allowEfos69B?: boolean }>(options: T): T {
  const { allowEfos69B, ...rest } = options;
  return (allowEfos69B === true ? { ...rest, allowEfos69B: true } : rest) as T;
}

export const polizasAndCfdiApi = {
  ...polizasApi,
  getCfdis: async (companyId: string, opts?: GetCfdisOptions): Promise<CfdiDocument[]> => {
    const list = await fetchWithTimeout(`/api/cfdis?companyId=${encodeURIComponent(companyId)}${opts?.cancelledOnly ? '&cancelled=true' : ''}`).then((r) =>
      handleResponse<CfdiDocument[]>(r)
    );
    if (!opts?.ejercicio && !opts?.periodo) return list;
    return list.filter((c) => {
      const effectiveDate =
        (c.tipoComprobante === 'P' || c.tipoComprobante === 'N') && c.fechaPago
          ? c.fechaPago
          : c.fecha;
      const parsed = parseCalendarDate(effectiveDate);
      if (opts.ejercicio && parsed.year !== opts.ejercicio) return false;
      if (opts.periodo && parsed.month !== opts.periodo) return false;
      return true;
    });
  },

  uploadCfdi: (payload: UploadCfdiPayload) =>
    fetchWithTimeout('/api/cfdis/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<CfdiDocument>(r)),

  batchUploadCfdiXmls: (companyId: string, xmlList: string[]) =>
    fetchWithTimeout('/api/cfdis/batch-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, xmlList })
    }).then((r) =>
      handleResponse<{ uploaded: CfdiDocument[]; skippedDuplicates: number }>(r)
    ),

  autoPolizaFromCfdi: (cfdiId: string, options?: AutoPolizaOptionsPayload) =>
    fetchWithTimeout(`/api/cfdis/${encodeURIComponent(cfdiId)}/auto-poliza`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stripFalseEfosFlag(options || {}))
    }).then((r) => handleResponse<Poliza>(r)),

  batchAutoPolizaFromCfdis: (
    cfdiIds: string[],
    options?: AutoPolizaOptionsPayload,
    _onProgress?: (current: number, total: number) => void
  ) =>
    fetchWithTimeout('/api/cfdis/batch-auto-poliza', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cfdiIds, ...stripFalseEfosFlag(options || {}) })
    }).then((r) =>
      handleResponse<{
        createdPolizas: Poliza[];
        count: number;
        failedCount?: number;
        errors?: Array<{ cfdiId: string; uuid?: string; error: string }>;
      }>(r)
    ),

  deleteCfdi: (cfdiId: string) =>
    fetchWithTimeout(`/api/cfdis/${encodeURIComponent(cfdiId)}`, {
      method: 'DELETE'
    }).then((r) => handleResponse<{ deleted: boolean }>(r)),

  getCfdiXml: (cfdiId: string) =>
    fetchWithTimeout(`/api/cfdis/${encodeURIComponent(cfdiId)}/xml`).then((r) =>
      handleResponse<{ xmlRaw: string }>(r).then((res) => res.xmlRaw)
    ),

  async fetchCloudCfdiXmlBatch(
    ids: readonly string[]
  ): Promise<Array<{ id: string; xml_raw?: string | null }>> {
    const out: Array<{ id: string; xml_raw?: string | null }> = [];
    for (const batch of chunkArray([...ids], 8)) {
      const items = await Promise.all(
        batch.map(async (id) => {
          try {
            const xml = await this.getCfdiXml(id);
            return { id, xml_raw: xml || null };
          } catch {
            return { id, xml_raw: null };
          }
        })
      );
      out.push(...items);
    }
    return out;
  },

  getReports: (companyId: string, year?: number, period?: number, _options?: { ignoreCierreAnual?: boolean }) =>
    fetchWithTimeout(`/api/reports?${buildPeriodQuery(companyId, year, period)}`).then((r) =>
      handleResponse<FinancialStatementsResponse>(r)
    ),

  getSatXml: (
    companyId: string,
    type: SatXmlType,
    year?: number,
    period?: number,
    options?: Omit<SatAnexo24Options, 'cfdiLookup'>
  ) => {
    const params = new URLSearchParams(buildPeriodQuery(companyId, year, period));
    params.set('type', type);
    if (options?.tipoEnvio) params.set('tipoEnvio', options.tipoEnvio);
    if (options?.fechaModBal) params.set('fechaModBal', options.fechaModBal);
    if (options?.balanzaLevel) params.set('balanzaLevel', options.balanzaLevel);
    if (options?.omitZeroAccounts) params.set('omitZeroAccounts', 'true');
    if (options?.tipoSolicitud) params.set('tipoSolicitud', options.tipoSolicitud);
    if (options?.numOrden) params.set('numOrden', options.numOrden);
    if (options?.numTramite) params.set('numTramite', options.numTramite);
    return fetchWithTimeout(`/api/sat-xml?${params.toString()}`).then((r) =>
      handleResponse<{ filename: string; type: string; xml: string }>(r)
    );
  },

  verifyCfdiSatStatus: (cfdiId: string) =>
    fetchWithTimeout(`/api/cfdis/${encodeURIComponent(cfdiId)}/verify-sat`, {
      method: 'POST'
    }).then((r) => handleResponse<SatCfdiStatusCheckResult>(r)),

  unlinkReversedCancelledCfdis: (
    companyId: string,
    cfdiIds: string[],
    reversePolizaId?: string
  ) =>
    fetchWithTimeout('/api/cfdis/unlink-reversed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId,
        cfdiIds,
        ...(reversePolizaId ? { reversePolizaId } : {})
      })
    }).then((r) => handleResponse<{ unlinkedCount: number }>(r))
};
