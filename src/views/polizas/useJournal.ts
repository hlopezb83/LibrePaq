import { useQuery } from '@tanstack/react-query';
import { afterTyping } from '../../lib/search-request';
import { apiClient } from '../../lib/api-client';
import { isGuestDemoMode } from '../../lib/sandbox/guest-demo-mode';
import { queryKeys } from '../../lib/query-keys';
import type { JournalQuery } from '../../shared/journal-query';
import { useListBlock } from '../../components/ListBlocks';
import { useCompany } from '../../context/CompanyContext';
import type { Poliza } from '../../shared/types';
import type { useEstadoListadoPolizas } from './useEstadoListadoPolizas';

type Options = Pick<ReturnType<typeof useEstadoListadoPolizas>, 'linked' | 'searchQuery' | 'originFilter' |
  'filterTipo' | 'parsedMin' | 'parsedMax'>;

export function useJournal(company: string, year: number, month: number, from: number, to: number,
  current: boolean, options: Options) {
  const { actorId, effectiveCompanyRole, isReadOnlySupportMode } = useCompany();
  const remote = typeof window !== 'undefined' && !isGuestDemoMode();
  const filters: JournalQuery = {
    year, month, from, to, kind: options.filterTipo, origin: options.originFilter,
    min: options.parsedMin ?? null, max: options.parsedMax ?? null,
    search: options.searchQuery, target: options.linked
  };
  const key = JSON.stringify([actorId, effectiveCompanyRole, isReadOnlySupportMode, company, filters]);
  const base = queryKeys.polizas(company, year, current ? month : 'ALL');
  const legacy = useQuery({
    queryKey: base, queryFn: () => apiClient.getPolizas(company, year, current ? month : 'ALL'),
    enabled: !remote && Boolean(company)
  });
  const index = useQuery({
    queryKey: [...base, 'index', key],
    queryFn: ({ signal }) => afterTyping(filters.search, signal, () => apiClient.getJournalIndex(company, filters)),
    enabled: remote && Boolean(company), gcTime: 0, retry: false
  });
  const summary = remote ? index.data : undefined;
  const block = useListBlock(summary?.ids.length ?? 0, key);
  const ids = summary?.ids.slice(block.start, block.end) ?? [];
  const page = useQuery({
    queryKey: [...base, 'page', key, ids, index.dataUpdatedAt],
    queryFn: () => block.start === 0 && summary?.first ? summary.first : apiClient.getJournalRows(company, ids),
    enabled: remote && ids.length > 0, gcTime: 0, retry: false
  });
  const readAll = async (fallback: Poliza[]) => {
    if (!summary) return fallback;
    const docs: Poliza[] = [];
    for (let i = 0; i < summary.ids.length; i += 100) {
      docs.push(...await apiClient.getJournalRows(company, summary.ids.slice(i, i + 100)));
    }
    return docs;
  };
  const source = remote ? index : legacy;
  return {
    rawPolizas: remote ? (ids.length ? page.data : undefined) : legacy.data,
    isLoading: source.isLoading || page.isLoading, isError: source.isError || page.isError,
    error: source.error ?? page.error, refetch: () => source.refetch(), summary, block, readAll
  };
}
