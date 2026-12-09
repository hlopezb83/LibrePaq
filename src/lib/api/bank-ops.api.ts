import type { BankCounterLineInput } from '../../shared/engine/bank-poliza-plan.engine';
import type { BankReconciliationResponse } from '../../shared/types';
import { buildPeriodQuery, fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';

export const bankOpsApi = {
  getBankReconciliation: (
    companyId: string,
    accountId: string,
    year?: number,
    period?: number
  ) =>
    fetchWithTimeout(
      `/api/bank-reconciliation?${buildPeriodQuery(
        companyId,
        year,
        period
      )}&accountId=${encodeURIComponent(accountId)}`
    ).then((r) => handleResponse<BankReconciliationResponse>(r)),

  addBankStatementLines: (payload: {
    companyId: string;
    accountId: string;
    lines: Array<{
      fecha: string;
      referencia: string;
      descripcion: string;
      cargoBanco: number;
      abonoBanco: number;
    }>;
  }) =>
    fetchWithTimeout('/api/bank-reconciliation/lines', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<BankReconciliationResponse>(r)),

  autoMatchBankReconciliation: (
    companyId: string,
    accountId: string,
    year?: number,
    period?: number
  ) =>
    fetchWithTimeout('/api/bank-reconciliation/auto-match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, accountId, year, period })
    }).then((r) =>
      handleResponse<{ matchedCount: number; reconciliation: BankReconciliationResponse }>(r)
    ),

  createPolizaFromBankLine: (
    lineId: string,
    options?: {
      counterAccountCode?: string;
      desglosarIva?: boolean;
      counterLines?: ReadonlyArray<BankCounterLineInput>;
    }
  ) =>
    fetchWithTimeout(`/api/bank-reconciliation/${encodeURIComponent(lineId)}/create-poliza`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options || {})
    }).then((r) =>
      handleResponse<{ createdPolizaId: string; reconciliation: BankReconciliationResponse }>(r)
    ),

  unmatchBankLine: (lineId: string) =>
    fetchWithTimeout(`/api/bank-reconciliation/${encodeURIComponent(lineId)}/unmatch`, {
      method: 'POST'
    }).then((r) =>
      handleResponse<{ unmatched: boolean; reconciliation: BankReconciliationResponse }>(r)
    ),

  manualMatchBankLine: (lineId: string, movementId: string) =>
    fetchWithTimeout(`/api/bank-reconciliation/${encodeURIComponent(lineId)}/manual-match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ movementId })
    }).then((r) =>
      handleResponse<{ matched: boolean; reconciliation: BankReconciliationResponse }>(r)
    ),

  deleteBankStatementLine: (lineId: string) =>
    fetchWithTimeout(`/api/bank-reconciliation/${encodeURIComponent(lineId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    }).then((r) =>
      handleResponse<{ deleted: boolean; reconciliation: BankReconciliationResponse }>(r)
    ),

  saveBankClosureBalance: (
    companyId: string,
    accountId: string,
    ejercicio: number,
    periodo: number,
    saldoBancoCierre: number
  ) =>
    fetchWithTimeout('/api/bank-reconciliation/closure-balance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ companyId, accountId, ejercicio, periodo, saldoBancoCierre })
    }).then((r) => handleResponse<void>(r)),

  deleteBankClosureBalance: (
    companyId: string,
    accountId: string,
    ejercicio: number,
    periodo: number
  ) =>
    fetchWithTimeout('/api/bank-reconciliation/closure-balance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ companyId, accountId, ejercicio, periodo, saldoBancoCierre: null })
    }).then((r) => handleResponse<void>(r))
};
