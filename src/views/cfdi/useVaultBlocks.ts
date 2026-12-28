import { useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { afterTyping } from '../../lib/search-request';
import { apiClient } from '../../lib/api-client';
import { isGuestDemoMode } from '../../lib/sandbox/guest-demo-mode';
import { vaultBlockSize, type VaultQuery } from '../../shared/vault-query';
import type { CfdiDocument } from '../../shared/types';
import { useCfdiFilters } from './useCfdiFilters';
import { useCloud69BSync } from './useCfdiSelection';

const empty: CfdiDocument[] = [];
export type VaultWindow = {
  ids: string[];
  count: number;
  locate: (index: number) => void;
  key: string;
};

export function useVaultBlocks(company: string, year: number, month: number, actor: string) {
  const remote = typeof window !== 'undefined' && !isGuestDemoMode();
  const legacy = useQuery({
    queryKey: ['cfdis', company],
    queryFn: () => apiClient.getCfdis(company),
    enabled: !remote && Boolean(company)
  });
  const docs = !remote && legacy.data ? legacy.data : empty;
  const local = useCfdiFilters(docs, year + '-' + String(month).padStart(2, '0'), company);
  const f = local.filters;
  const request: VaultQuery = { year, month, scope: f.periodScope, tab: f.tab, kind: f.tipoFilter,
    status: f.statusSatFilter, method: f.metodoFilter, payment: f.formaPagoFilter,
    search: f.searchQuery.trim(), sort: f.sortField, dir: f.sortDir };
  const key = JSON.stringify([company, actor, request]);
  const index = useQuery({
    queryKey: ['cfdis', company, 'index', key],
    queryFn: ({ signal }) => afterTyping(request.search, signal, () => apiClient.getVaultIndex(company, request)),
    enabled: remote && Boolean(company),
    retry: false, gcTime: 0
  });
  const data = remote ? index.data : undefined;
  const [position, setPosition] = useState({ key, block: 0 });
  const count = data?.ids.length ?? 0;
  const block = position.key === key ? Math.min(position.block, Math.max(0, Math.ceil(count / vaultBlockSize) - 1)) : 0;
  const first = Math.max(0, block - 1);
  const neighbors = data?.first && block >= 2 ? [block, block + 1] : [first, block, block + 1];
  const pages = useQueries({
    queries: data ? neighbors.filter((v, i, list) =>
      list.indexOf(v) === i && v * vaultBlockSize < count
    ).map(page => {
      const ids = data.ids.slice(page * vaultBlockSize, (page + 1) * vaultBlockSize);
      return {
        queryKey: ['cfdis', company, 'window', key, page, index.dataUpdatedAt, ids],
        queryFn: () => page === 0 && data.first ? data.first : apiClient.getVaultRows(company, ids),
        retry: false, gcTime: 0
      };
    }) : []
  });
  // El orden proviene del servidor. No aplicar un segundo orden a una ventana parcial.
  const [before, current, after] = pages.map(p => p.data);
  const rows = useMemo(() => [...(before ?? []), ...(current ?? []), ...(after ?? [])], [before, current, after]);
  const cfdis = remote ? rows : docs;
  useCloud69BSync(company, cfdis);
  const failed = pages.find(p => p.isError);
  const pending = pages.length > 0 && pages.every(p => !p.data) && block === 0;
  const view: VaultWindow | undefined = data ? {
    count, ids: data.ids, key,
    locate: index => {
      const next = Math.floor(index / vaultBlockSize);
      if (next !== block && index >= 0 && index < count) setPosition({ key, block: next });
    }
  } : undefined;
  const filters = data ? {
    ...f, filteredCfdis: rows, sortedCfdis: rows, filteredTotals: data.totals,
    countInCurrentYear: data.year, countInCurrentPeriod: data.month,
    emitidosCount: data.issued, recibidosCount: data.received
  } : f;
  const source = remote ? index : legacy;
  return {
    cfdis, filters, pendingCfdis: local.pendingCfdis, data, view, remote,
    isLoading: source.isLoading || pending, isError: source.isError || Boolean(failed),
    error: source.error ?? failed?.error,
    refetch: () => failed ? failed.refetch() : source.refetch()
  };
}
