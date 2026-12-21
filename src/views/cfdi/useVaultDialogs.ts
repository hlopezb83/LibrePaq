import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { readSelection } from './vaultFiles';
import type { VaultWindow } from './useVaultBlocks';

export function useVaultDialogs(
  activeCompanyId: string, view: VaultWindow | undefined, selectedCfdiIds: Set<string>,
  isBatchPreviewOpen: boolean, isSatMetadataOpen: boolean
) {
  const remote = !!view;
  const ids = remote && isBatchPreviewOpen ? [...selectedCfdiIds] : [];
  const preview = useQuery({
    queryKey: ['cfdis', activeCompanyId, 'preview', view?.key, ids],
    queryFn: ({ signal }) => readSelection(activeCompanyId, ids, signal),
    enabled: remote && isBatchPreviewOpen && ids.length > 0, gcTime: 0, retry: false
  });
  const metadata = useQuery({
    queryKey: ['cfdis', activeCompanyId, 'metadata', view?.key],
    queryFn: () => apiClient.getCfdis(activeCompanyId),
    enabled: remote && isSatMetadataOpen, gcTime: 0, retry: false
  });
  const waiting = isBatchPreviewOpen ? preview : isSatMetadataOpen ? metadata : null;
  return { preview: preview.data, metadata: metadata.data, waiting };
}
