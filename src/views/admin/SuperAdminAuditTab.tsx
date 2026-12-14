import { useCallback, useState } from 'react';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import type { AdminAuditLogEntry, AdminAuditLogsPageQuery } from '../../shared/admin-types';
export { getActionBadge, formatMetadataValue, TARGET_TYPE_LABELS, METADATA_KEY_LABELS, formatMetadataSummary } from './formatoAuditoria';
import { HistorialAdmin } from './HistorialAdmin';

export interface SuperAdminAuditTabProps {
  logs: AdminAuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: AdminAuditLogsPageQuery;
  onQueryChange: (next: AdminAuditLogsPageQuery) => void;
  isLoading: boolean;
  isFetching?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

export function useHistorialAdmin({
  logs, total, page, pageSize, totalPages, query, onQueryChange, isLoading, isFetching = false, isError = false, onRetry
}: SuperAdminAuditTabProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { copiedKey: copiedTargetId, copy: copyTargetId } = useCopyToClipboard<string>(1800);

  const handleSearchChange = useCallback(
    (search: string) => {
      onQueryChange({ ...query, page: 1, search });
    },
    [query, onQueryChange]
  );

  return {
    logs, total, page, pageSize, totalPages, query, onQueryChange, isLoading, isFetching,
    isError, onRetry, expandedId, setExpandedId, copiedTargetId, copyTargetId,
    handleSearchChange
  };
}

export function SuperAdminAuditTab(props: SuperAdminAuditTabProps) {
  const estado = useHistorialAdmin(props);
  return <HistorialAdmin {...estado} />;
}
