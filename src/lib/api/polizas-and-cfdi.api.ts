import type { SatAnexo24Options, SatXmlType } from '../../shared/sat-anexo24';
import type {
  CfdiDocument,
  FinancialStatementsResponse,
  Poliza,
  PolizaType,
  SatCfdiStatusCheckResult
} from '../../shared/types';
import { buildPeriodQuery, fetchWithTimeout, handleResponse } from './api-helpers';

/** `allowEfos69B` solo viaja como `true` (confirmación explícita); nunca se envía `false`/indefinido. */
function stripFalseEfosFlag<T extends { allowEfos69B?: boolean }>(options: T): T {
  const { allowEfos69B, ...rest } = options;
  return (allowEfos69B === true ? { ...rest, allowEfos69B: true } : rest) as T;
}

export const polizasAndCfdiApi = {
  getPolizas: (companyId: string, year?: number, period?: number | 'ALL') => {
    const qs =
      period === 'ALL'
        ? `${buildPeriodQuery(companyId, year, undefined)}&period=ALL`
        : buildPeriodQuery(companyId, year, period);
    return fetchWithTimeout(`/api/polizas?${qs}`).then((r) => handleResponse<Poliza[]>(r));
  },

  createPoliza: (payload: {
    companyId: string;
    tipo: PolizaType;
    fecha: string;
    periodo?: number;
    concepto: string;
    cfdiUuid?: string | null;
    cfdiUuids?: string[];
    origin?: 'MANUAL' | 'ADD_AUTO' | 'CIERRE_ANUAL';
    reversedPolizaId?: string | null;
    systemJobKey?: string | null;
    movements: Array<{
      accountId: string;
      referencia?: string;
      concepto?: string;
      cargo: number;
      abono: number;
      cargoMe?: number | null;
      abonoMe?: number | null;
      tipoCambio?: number | null;
      cfdiUuid?: string | null;
      businessSegmentId?: string | null;
    }>;
  }) =>
    fetchWithTimeout('/api/polizas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<Poliza>(r)),

  updatePoliza: (
    polizaId: string,
    payload: {
      tipo: PolizaType;
      fecha: string;
      periodo?: number | null;
      concepto: string;
      cfdiUuid?: string | null;
      cfdiUuids?: string[];
      origin?: 'MANUAL' | 'ADD_AUTO' | 'CIERRE_ANUAL';
      reversedPolizaId?: string | null;
      systemJobKey?: string | null;
      movements: Array<{
        accountId: string;
        referencia?: string;
        concepto?: string;
        cargo: number;
        abono: number;
        cargoMe?: number | null;
        abonoMe?: number | null;
        tipoCambio?: number | null;
        cfdiUuid?: string | null;
        businessSegmentId?: string | null;
      }>;
    }
  ) =>
    fetchWithTimeout(`/api/polizas/${encodeURIComponent(polizaId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<{ updated: boolean }>(r)),

  deletePoliza: (polizaId: string) =>
    fetchWithTimeout(`/api/polizas/${encodeURIComponent(polizaId)}`, {
      method: 'DELETE'
    }).then((r) => handleResponse<{ deleted: boolean }>(r)),

  transitionPolizaReviewStatus: (_companyId: string, polizaId: string, reviewStatus: 'BORRADOR' | 'REVISADA' | 'APROBADA') =>
    fetchWithTimeout(`/api/polizas/${encodeURIComponent(polizaId)}/review-status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewStatus })
    }).then((r) => handleResponse<{ id: string; companyId: string; reviewStatus: string }>(r)),

  closeYearPoliza: (companyId: string, ejercicio?: number) =>
    fetchWithTimeout('/api/polizas/close-year', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ejercicio !== undefined ? { companyId, ejercicio } : { companyId })
    }).then((r) =>
      handleResponse<{ closed: boolean; polizaId: string; utilidadTraspasada: number }>(r)
    ),

  reclassifyAccountMovements: (payload: {
    companyId: string;
    fromAccountId: string;
    toAccountId: string;
    ejercicio: number;
    periodFrom?: number;
    periodTo?: number;
  }) =>
    fetchWithTimeout('/api/polizas/reclassify-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) =>
      handleResponse<{ updatedMovementsCount: number; affectedPolizasCount: number }>(r)
    ),

  getCfdis: (companyId: string) =>
    fetchWithTimeout(`/api/cfdis?companyId=${encodeURIComponent(companyId)}`).then((r) =>
      handleResponse<CfdiDocument[]>(r)
    ),

  uploadCfdi: (payload: {
    companyId: string;
    xmlRaw?: string;
    tipoComprobante?: 'I' | 'E' | 'P' | 'N';
    direction?: 'EMITIDO' | 'RECIBIDO';
    counterpartyRfc?: string;
    counterpartyName?: string;
    conceptoPrincipal?: string;
    subtotal?: number;
    isrRetenido?: number;
    ivaRetenido?: number;
    metodoPago?: 'PUE' | 'PPD';
    uuidRelacionado?: string | null;
    fecha?: string;
  }) =>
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

  autoPolizaFromCfdi: (
    cfdiId: string,
    options?: {
      operationAccountCode?: string;
      counterAccountCode?: string;
      deductiblePct?: number;
      /** Solo con confirmación explícita del usuario (CFDI RECIBIDO con EFOS 69-B Presunto). */
      allowEfos69B?: boolean;
      businessSegmentId?: string | null;
    }
  ) =>
    fetchWithTimeout(`/api/cfdis/${encodeURIComponent(cfdiId)}/auto-poliza`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stripFalseEfosFlag(options || {}))
    }).then((r) => handleResponse<Poliza>(r)),

  batchAutoPolizaFromCfdis: (
    cfdiIds: string[],
    options?: {
      operationAccountCode?: string;
      counterAccountCode?: string;
      deductiblePct?: number;
      allowEfos69B?: boolean;
      businessSegmentId?: string | null;
    },
    _onProgress?: (current: number, total: number) => void
  ) =>
    fetchWithTimeout('/api/cfdis/batch-auto-poliza', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cfdiIds, ...stripFalseEfosFlag(options || {}) })
    }).then((r) => handleResponse<{ createdPolizas: Poliza[]; count: number }>(r)),

  deleteCfdi: (cfdiId: string) =>
    fetchWithTimeout(`/api/cfdis/${encodeURIComponent(cfdiId)}`, {
      method: 'DELETE'
    }).then((r) => handleResponse<{ deleted: boolean }>(r)),

  getCfdiXml: (cfdiId: string) =>
    fetchWithTimeout(`/api/cfdis/${encodeURIComponent(cfdiId)}/xml`).then((r) =>
      handleResponse<{ xmlRaw: string }>(r).then((res) => res.xmlRaw)
    ),

  getReports: (companyId: string, year?: number, period?: number) =>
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
