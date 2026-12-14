import type { Poliza } from '../../shared/types';
import { resolveCloseYearPolizaArgs, type CloseYearPolizaOptions } from '../close-year-args';
import type { CreatePolizaPayload, UpdatePolizaPayload } from '../data-client.types';
import { buildPeriodQuery, fetchWithTimeout, handleResponse } from './api-helpers';
export const polizasApi = {
  getPolizas: (companyId: string, year?: number, period?: number | 'ALL', polizaId?: string) => {
    const qs =
      period === 'ALL'
        ? `${buildPeriodQuery(companyId, year, undefined)}&period=ALL`
        : buildPeriodQuery(companyId, year, period);
    const exact = polizaId ? `&polizaId=${encodeURIComponent(polizaId)}` : '';
    return fetchWithTimeout(`/api/polizas?${qs}${exact}`).then((r) => handleResponse<Poliza[]>(r));
  },

  createPoliza: (payload: CreatePolizaPayload) =>
    fetchWithTimeout('/api/polizas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<Poliza>(r)),

  updatePoliza: (polizaId: string, payload: UpdatePolizaPayload) =>
    fetchWithTimeout(`/api/polizas/${encodeURIComponent(polizaId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<{ updated: boolean }>(r)),

  deletePoliza: (polizaId: string, _opts?: { skipAssetRevert?: boolean; actorRole?: string | null }) =>
    fetchWithTimeout(`/api/polizas/${encodeURIComponent(polizaId)}`, {
      method: 'DELETE'
    }).then((r) => handleResponse<{ deleted: boolean }>(r)),

  transitionPolizaReviewStatus: (_companyId: string, polizaId: string, reviewStatus: 'BORRADOR' | 'REVISADA' | 'APROBADA') =>
    fetchWithTimeout(`/api/polizas/${encodeURIComponent(polizaId)}/review-status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewStatus })
    }).then((r) => handleResponse<{ id: string; companyId: string; reviewStatus: string }>(r)),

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
    return fetchWithTimeout('/api/polizas/close-year', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then((r) =>
      handleResponse<{ closed: boolean; polizaId: string; utilidadTraspasada: number }>(r)
    );
  },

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

};
