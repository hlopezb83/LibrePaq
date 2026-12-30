import type { ReclassifyAccountInput } from '../../shared/types/chart.types';
import type { Poliza } from '../../shared/types';
import { resolveCloseYearPolizaArgs, type CloseYearPolizaOptions } from '../close-year-args';
import type { CreatePolizaPayload, UpdatePolizaPayload } from '../data-client.types';
import { buildPeriodQuery } from './api-helpers';
import { jsonBody, request } from './api-request';
export const polizasApi = {
  getPolizas: (companyId: string, year?: number, period?: number | 'ALL', polizaId?: string) => {
    const qs =
      period === 'ALL'
        ? `${buildPeriodQuery(companyId, year, undefined)}&period=ALL`
        : buildPeriodQuery(companyId, year, period);
    const exact = polizaId ? `&polizaId=${encodeURIComponent(polizaId)}` : '';
    return request<Poliza[]>(`/api/polizas?${qs}${exact}`);
  },

  createPoliza: (payload: CreatePolizaPayload) =>
    request<Poliza>('/api/polizas', jsonBody('POST', payload)),

  updatePoliza: (polizaId: string, payload: UpdatePolizaPayload) =>
    request<{ updated: boolean }>(`/api/polizas/${encodeURIComponent(polizaId)}`, jsonBody('PUT', payload)),

  deletePoliza: (polizaId: string, _opts?: { skipAssetRevert?: boolean; actorRole?: string | null }) =>
    request<{ deleted: boolean }>(`/api/polizas/${encodeURIComponent(polizaId)}`, { method: 'DELETE' }),

  transitionPolizaReviewStatus: (_companyId: string, polizaId: string, reviewStatus: 'BORRADOR' | 'REVISADA' | 'APROBADA') =>
    request<{ id: string; companyId: string; reviewStatus: string }>(
      `/api/polizas/${encodeURIComponent(polizaId)}/review-status`,
      jsonBody('PATCH', { reviewStatus })
    ),

  closeYearPoliza: (
    companyId: string,
    optionsOrYear?: number | boolean | CloseYearPolizaOptions,
    explicitYear?: number
  ) => {
    const { ejercicio, switchToPeriod13, hasExplicitSwitch } = resolveCloseYearPolizaArgs(
      optionsOrYear,
      explicitYear
    );
    const body = {
      companyId,
      ...(ejercicio !== undefined ? { ejercicio } : {}),
      ...(hasExplicitSwitch ? { switchToPeriod13 } : {})
    };
    return request<{ closed: boolean; polizaId: string; utilidadTraspasada: number }>(
      '/api/polizas/close-year',
      jsonBody('POST', body)
    );
  },

  reclassifyAccountMovements: (payload: ReclassifyAccountInput) =>
    request<{ updatedMovementsCount: number; affectedPolizasCount: number }>(
      '/api/polizas/reclassify-account',
      jsonBody('POST', payload)
    )
};
