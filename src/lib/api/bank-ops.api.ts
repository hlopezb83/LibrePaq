import type { IncomingBankCsvLine } from '../../shared/engine/bank-statement-import';
import type { BankCounterLineInput } from '../../shared/engine/bank-poliza-plan.engine';
import type { BankReconciliationResponse } from '../../shared/types';
import { buildPeriodQuery, getAuthHeaders } from './api-helpers';
import { jsonBody, request } from './api-request';

export const bankOpsApi = {
  getBankReconciliation: (
    companyId: string,
    accountId: string,
    year?: number,
    period?: number
  ) =>
    request<BankReconciliationResponse>(
      `/api/bank-reconciliation?${buildPeriodQuery( companyId, year, period )}&accountId=${encodeURIComponent(accountId)}`
    ),

  addBankStatementLines: (payload: {
    companyId: string;
    accountId: string;
    lines: IncomingBankCsvLine[];
  }) =>
    request<BankReconciliationResponse>('/api/bank-reconciliation/lines', jsonBody('POST', payload)),

  autoMatchBankReconciliation: (
    companyId: string,
    accountId: string,
    year?: number,
    period?: number
  ) =>
    request<{ matchedCount: number; reconciliation: BankReconciliationResponse }>(
      '/api/bank-reconciliation/auto-match',
      jsonBody('POST', { companyId, accountId, year, period })
    ),

  createPolizaFromBankLine: (
    lineId: string,
    options?: {
      counterAccountCode?: string;
      desglosarIva?: boolean;
      counterLines?: ReadonlyArray<BankCounterLineInput>;
    }
  ) =>
    request<{ createdPolizaId: string; reconciliation: BankReconciliationResponse }>(
      `/api/bank-reconciliation/${encodeURIComponent(lineId)}/create-poliza`,
      jsonBody('POST', options || {})
    ),

  unmatchBankLine: (lineId: string) =>
    request<{ unmatched: boolean; reconciliation: BankReconciliationResponse }>(
      `/api/bank-reconciliation/${encodeURIComponent(lineId)}/unmatch`,
      { method: 'POST' }
    ),

  manualMatchBankLine: (lineId: string, movementId: string) =>
    request<{ matched: boolean; reconciliation: BankReconciliationResponse }>(
      `/api/bank-reconciliation/${encodeURIComponent(lineId)}/manual-match`,
      jsonBody('POST', { movementId }, getAuthHeaders())
    ),

  deleteBankStatementLine: (lineId: string) =>
    request<{ deleted: boolean; reconciliation: BankReconciliationResponse }>(
      `/api/bank-reconciliation/${encodeURIComponent(lineId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ),

  saveBankClosureBalance: (
    companyId: string,
    accountId: string,
    ejercicio: number,
    periodo: number,
    saldoBancoCierre: number
  ) =>
    request<void>(
      '/api/bank-reconciliation/closure-balance',
      jsonBody('PUT', { companyId, accountId, ejercicio, periodo, saldoBancoCierre }, getAuthHeaders())
    ),

  deleteBankClosureBalance: (
    companyId: string,
    accountId: string,
    ejercicio: number,
    periodo: number
  ) =>
    request<void>(
      '/api/bank-reconciliation/closure-balance',
      jsonBody('PUT', { companyId, accountId, ejercicio, periodo, saldoBancoCierre: null }, getAuthHeaders())
    )
};
