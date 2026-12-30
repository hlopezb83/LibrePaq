import type {
  AccountingRuleRecord,
  UpsertAccountingRulePayload
} from '../../shared/types/accounting-rules.types';
import { getAuthHeaders } from './api-helpers';
import { jsonBody, request } from './api-request';

export const accountingRulesApi = {
  listAccountingRules: (companyId: string) =>
    request<AccountingRuleRecord[]>(
      `/api/companies/${encodeURIComponent(companyId)}/accounting-rules`,
      { headers: getAuthHeaders() }
    ),

  upsertAccountingRule: (payload: UpsertAccountingRulePayload) =>
    request<AccountingRuleRecord>(
      `/api/companies/${encodeURIComponent(payload.companyId)}/accounting-rules`,
      jsonBody('POST', payload, getAuthHeaders())
    ),

  deleteAccountingRule: (companyId: string, ruleId: string) =>
    request<{ deleted: boolean }>(
      `/api/companies/${encodeURIComponent(companyId)}/accounting-rules/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    )
};
