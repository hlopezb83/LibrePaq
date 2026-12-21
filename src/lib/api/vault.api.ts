import { vaultIndex, vaultBlock, orderVaultRows, type VaultReader } from '../../shared/vault-query';
import { journalIndex, orderJournal, type JournalReader } from '../../shared/journal-query';
import type { Poliza, CfdiDocument } from '../../shared/types';
import { fetchWithTimeout, handleResponse } from './api-helpers';

import { metricValue, type CountReader } from '../../shared/workspace-count';

export async function getMonitorCounts(companyId: string) {
  const response = await fetchWithTimeout('/api/workspace/monitor?' + new URLSearchParams({ companyId }));
  const data = await handleResponse<{ total: unknown; pending: unknown }>(response);
  return { total: metricValue.parse(data.total), pending: metricValue.parse(data.pending) };
}

export const localVault: VaultReader & JournalReader & CountReader = {
  async getWorkspaceCount(companyId, metric, y, m, account = '') {
    const qs = new URLSearchParams({ companyId, metric, year: String(y), month: String(m), account });
    return metricValue.parse(await handleResponse<unknown>(await fetchWithTimeout('/api/workspace/count?' + qs)));
  },
  async getJournalIndex(companyId, filters) {
    const qs = new URLSearchParams({ companyId, filters: JSON.stringify(filters) });
    return journalIndex.parse(await handleResponse<unknown>(await fetchWithTimeout('/api/journal/index?' + qs)));
  },
  async getJournalRows(companyId, ids) {
    const qs = new URLSearchParams({ companyId, ids: JSON.stringify(vaultBlock.parse(ids)) });
    return orderJournal(companyId, ids, await handleResponse<Poliza[]>(await fetchWithTimeout('/api/journal/rows?' + qs)));
  },
  async getVaultIndex(companyId, filters) {
    const qs = new URLSearchParams({ companyId, filters: JSON.stringify(filters) });
    const response = await fetchWithTimeout('/api/vault/index?' + qs);
    return vaultIndex.parse(await handleResponse<unknown>(response));
  },
  async getVaultRows(companyId, ids, xml = false) {
    const qs = new URLSearchParams({ companyId, ids: JSON.stringify(vaultBlock.parse(ids)), xml: String(xml) });
    const rows = await handleResponse<CfdiDocument[]>(await fetchWithTimeout('/api/vault/rows?' + qs));
    return orderVaultRows(companyId, ids, rows);
  }
};
