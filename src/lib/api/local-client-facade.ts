import type { Company } from '../../shared/types';
import type { LibrePaqDataClient } from '../data-client.types';
import { buildDespachoMonitorRowsFromSource } from '../despacho-monitor-light';
import { accountingRulesApi } from './accounting-rules.api';
import { adminApi } from './admin.api';
import { annualTaxApi } from './annual-tax.api';
import { bankN1Api } from './bank-n1.api';
import { bankOpsApi } from './bank-ops.api';
import { companiesAndAccountsApi } from './companies-and-accounts.api';
import { fiscalLocalOpsApi } from './fiscal-local-ops.api';
import { fiscalParamsApi } from './fiscal-params.api';
import { inventoryApi } from './inventory.api';
import { polizasAndCfdiApi } from './polizas-and-cfdi.api';
import { satFielApi } from './sat-fiel.api';
import { templatesSegmentsApi } from './templates-segments.api';

import { localVault, getMonitorCounts } from './vault.api';

const baseLocalClient = {
  ...localVault,
  ...companiesAndAccountsApi,
  ...polizasAndCfdiApi,
  ...bankOpsApi,
  ...fiscalParamsApi,
  ...satFielApi,
  ...fiscalLocalOpsApi,
  ...adminApi,
  ...templatesSegmentsApi,
  ...accountingRulesApi,
  ...annualTaxApi,
  ...inventoryApi,
  ...bankN1Api
};

export const localApiClient = {
  ...baseLocalClient,
  fetchDespachoMonitorRows: (companies: readonly Company[]) =>
    companies.length === 0 ? Promise.resolve([]) : buildDespachoMonitorRowsFromSource(companies, { ...baseLocalClient, getMonitorCounts })
} satisfies LibrePaqDataClient;
