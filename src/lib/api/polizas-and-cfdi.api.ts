import { chunkArray } from '../../shared/array-utils';
import { parseCalendarDate } from '../../shared/date-utils';
import type { SatAnexo24Options, SatXmlType } from '../../shared/sat-anexo24';
import type { CfdiDocument, FinancialStatementsResponse, Poliza, SatCfdiStatusCheckResult } from '../../shared/types';
import type { AutoPolizaOptionsPayload, GetCfdisOptions, UploadCfdiPayload } from '../data-client.types';
import { buildPeriodQuery } from './api-helpers';
import { jsonBody, request } from './api-request';
import { polizasApi } from './polizas.api';

/** `allowEfos69B` solo viaja como `true` (confirmación explícita); nunca se envía `false`/indefinido. */
function stripFalseEfosFlag<T extends { allowEfos69B?: boolean }>(options: T): T {
  const { allowEfos69B, ...rest } = options;
  return (allowEfos69B === true ? { ...rest, allowEfos69B: true } : rest) as T;
}

export const polizasAndCfdiApi = {
  ...polizasApi,
  getCfdis: async (companyId: string, opts?: GetCfdisOptions): Promise<CfdiDocument[]> => {
    const list = await request<CfdiDocument[]>(
      `/api/cfdis?companyId=${encodeURIComponent(companyId)}${opts?.cancelledOnly ? '&cancelled=true' : ''}`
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
    request<CfdiDocument>('/api/cfdis/upload', jsonBody('POST', payload)),

  batchUploadCfdiXmls: (companyId: string, xmlList: string[]) =>
    request<{ uploaded: CfdiDocument[]; skippedDuplicates: number }>(
      '/api/cfdis/batch-upload',
      jsonBody('POST', { companyId, xmlList })
    ),

  autoPolizaFromCfdi: (cfdiId: string, options?: AutoPolizaOptionsPayload) =>
    request<Poliza>(
      `/api/cfdis/${encodeURIComponent(cfdiId)}/auto-poliza`,
      jsonBody('POST', stripFalseEfosFlag(options || {}))
    ),

  batchAutoPolizaFromCfdis: (
    cfdiIds: string[],
    options?: AutoPolizaOptionsPayload,
    _onProgress?: (current: number, total: number) => void
  ) =>
    request<{
      createdPolizas: Poliza[];
      count: number;
      failedCount?: number;
      errors?: Array<{ cfdiId: string; uuid?: string; error: string }>;
    }>('/api/cfdis/batch-auto-poliza', jsonBody('POST', { cfdiIds, ...stripFalseEfosFlag(options || {}) })),

  deleteCfdi: (cfdiId: string) =>
    request<{ deleted: boolean }>(`/api/cfdis/${encodeURIComponent(cfdiId)}`, { method: 'DELETE' }),

  getCfdiXml: (cfdiId: string) =>
    request<{ xmlRaw: string }>(`/api/cfdis/${encodeURIComponent(cfdiId)}/xml`).then((res) => res.xmlRaw),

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
    request<FinancialStatementsResponse>(`/api/reports?${buildPeriodQuery(companyId, year, period)}`),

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
    return request<{ filename: string; type: string; xml: string }>(`/api/sat-xml?${params.toString()}`);
  },

  verifyCfdiSatStatus: (cfdiId: string) =>
    request<SatCfdiStatusCheckResult>(`/api/cfdis/${encodeURIComponent(cfdiId)}/verify-sat`, { method: 'POST' }),

  unlinkReversedCancelledCfdis: (
    companyId: string,
    cfdiIds: string[],
    reversePolizaId?: string
  ) =>
    request<{ unlinkedCount: number }>(
      '/api/cfdis/unlink-reversed',
      jsonBody('POST', { companyId, cfdiIds, ...(reversePolizaId ? { reversePolizaId } : {}) })
    )
};
