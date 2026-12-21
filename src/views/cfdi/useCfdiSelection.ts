import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { installBrowserSat69BStorage } from '../../lib/sat-69b-storage';
import type { CfdiDocument } from '../../shared/types';
import { computeNextCfdiSelection } from './cfdiXmlUploadHelpers';

export function useBeforeUnloadGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [active]);
}

export function useCloud69BSync(activeCompanyId: string, cfdis: readonly CfdiDocument[]) {
  installBrowserSat69BStorage();
  const rfcs = useMemo(
    () =>
      Array.from(
        new Set(cfdis.flatMap((c) => [c.emisorRfc, c.receptorRfc]).filter(Boolean))
      ).sort(),
    [cfdis]
  );
  const rfcsKey = rfcs.join(',');

  return useQuery({
    queryKey: queryKeys.cloud69bCheck(activeCompanyId, rfcsKey),
    queryFn: () => apiClient.checkRfcsAgainstCloud69B(rfcs, activeCompanyId),
    enabled: Boolean(activeCompanyId && rfcs.length > 0),
    staleTime: 5 * 60_000,
    retry: false
  });
}

/**
 * Gestiona la selección múltiple segura en la Bóveda ADD:
 * - Deriva `visibleSelectedIds` contra `filteredCfdis` para erradicar acciones fantasma sobre filas ocultas.
 * - Poda `selectedCfdiIds` cuando cambian filtros, pestaña o periodo.
 */
export function useCfdiSelection(
  rows: readonly CfdiDocument[], activeCompanyId: string, allIds?: string[], loading = false
) {
  const [selectedCfdiIds, setSelectedCfdiIds] = useState<Set<string>>(new Set());
  const lastSelectedIdRef = useRef<string | null>(null);
  const company = useRef(activeCompanyId);
  const ids = useMemo(() => allIds ?? rows.map(row => row.id), [allIds, rows]);
  const visible = useMemo(() => {
    if (company.current !== activeCompanyId || loading) return new Set<string>();
    if (!selectedCfdiIds.size) return selectedCfdiIds;
    const retained = ids.filter(id => selectedCfdiIds.has(id));
    return retained.length === selectedCfdiIds.size ? selectedCfdiIds : new Set(retained);
  }, [activeCompanyId, ids, loading, selectedCfdiIds]);

  useEffect(() => {
    company.current = activeCompanyId;
    setSelectedCfdiIds(new Set());
    lastSelectedIdRef.current = null;
  }, [activeCompanyId]);

  useEffect(() => {
    if (!loading && visible !== selectedCfdiIds) setSelectedCfdiIds(visible);
  }, [visible, selectedCfdiIds, loading]);

  const toggleSelectAll = useCallback(() => {
    setSelectedCfdiIds(visible.size === ids.length ? new Set() : new Set(ids));
  }, [ids, visible]);

  const toggleSelectOne = useCallback((id: string, shiftKey = false) => {
    const last = lastSelectedIdRef.current;
    lastSelectedIdRef.current = id;
    setSelectedCfdiIds(prev => computeNextCfdiSelection(prev, rows, id, last, shiftKey, ids));
  }, [rows, ids]);
  return { selectedCfdiIds: visible, setSelectedCfdiIds, toggleSelectAll, toggleSelectOne };
}
