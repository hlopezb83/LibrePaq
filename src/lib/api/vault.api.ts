import { vaultIndex, vaultBlock, orderVaultRows, type VaultReader } from '../../shared/vault-query';
import { journalIndex, orderJournal, type JournalReader } from '../../shared/journal-query';
import type { Poliza, CfdiDocument } from '../../shared/types';
import { metricValue, type CountReader } from '../../shared/workspace-count';
import { request } from './api-request';

export async function getMonitorCounts(companyId: string) {
  const qs = new URLSearchParams({ companyId });
  const data = await request<{ total: unknown; pending: unknown }>('/api/workspace/monitor?' + qs);
  return { total: metricValue.parse(data.total), pending: metricValue.parse(data.pending) };
}

export const localVault: VaultReader & JournalReader & CountReader = {
  async getWorkspaceCount(companyId, metric, y, m, account = '') {
    const qs = new URLSearchParams({ companyId, metric, year: String(y), month: String(m), account });
    return metricValue.parse(await request<unknown>('/api/workspace/count?' + qs));
  },
  async getJournalIndex(companyId, filters) {
    const qs = new URLSearchParams({ companyId, filters: JSON.stringify(filters) });
    const data = await request<{ first?: Poliza[] }>('/api/journal/index?' + qs);
    const index = journalIndex.parse(data);
    return data.first ? { ...index, first: orderJournal(companyId, index.ids.slice(0, 50), data.first) } : index;
  },
  async getJournalRows(companyId, ids) {
    const qs = new URLSearchParams({ companyId, ids: JSON.stringify(vaultBlock.parse(ids)) });
    return orderJournal(companyId, ids, await request<Poliza[]>('/api/journal/rows?' + qs));
  },
  async getVaultIndex(companyId, filters) {
    const qs = new URLSearchParams({ companyId, filters: JSON.stringify(filters) });
    const data = await request<{ first?: CfdiDocument[] }>('/api/vault/index?' + qs);
    const index = vaultIndex.parse(data);
    return data.first ? { ...index, first: orderVaultRows(companyId, index.ids.slice(0, 100), data.first) } : index;
  },
  async getVaultRows(companyId, ids, xml = false) {
    const qs = new URLSearchParams({ companyId, ids: JSON.stringify(vaultBlock.parse(ids)), xml: String(xml) });
    const rows = await request<CfdiDocument[]>('/api/vault/rows?' + qs);
    return orderVaultRows(companyId, ids, rows);
  }
};
