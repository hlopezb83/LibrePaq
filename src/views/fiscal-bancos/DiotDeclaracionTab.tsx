import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import type { DiotReportResponse } from '../../shared/types';
import { type DiotSupplierRowWithEfos } from './DiotSuppliersTable';
import { DiotContenido } from './DiotContenido';
import { useEntregaOperativa } from '../../hooks/useEntregaOperativa';

export interface DiotDeclaracionTabProps {
  isLoadingDiot: boolean;
  diotData: DiotReportResponse | null | undefined;
  isErrorDiot?: boolean;
  onRetryDiot?: () => void;
  onExportDiotCsv: () => void;
  onDownloadDiotTxt: () => void;
  copiedBatch?: boolean;
  setCopiedBatch?: (b: boolean) => void;
  onClassifySupplier?: (row: DiotSupplierRowWithEfos) => void;
}

export function useDeclaracionDiot({
  isLoadingDiot,
  diotData,
  isErrorDiot,
  onRetryDiot,
  onExportDiotCsv,
  onDownloadDiotTxt,
  copiedBatch = false,
  setCopiedBatch,
  onClassifySupplier
}: DiotDeclaracionTabProps) {
  const { isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = isReadOnlyClient || isReadOnlySupportMode;
  const toast = useToast();
  const [is69BModalOpen, setIs69BModalOpen] = useState(false);
  const { copiedKey, copy } = useCopyToClipboard<'diot'>(2000);
  const isCopied = copiedKey === 'diot' || copiedBatch;

  useEffect(() => {
    setCopiedBatch?.(copiedKey === 'diot');
  }, [copiedKey, setCopiedBatch]);

  const diotCompanyId = diotData?.company.id ?? '';
  const { deliver } = useEntregaOperativa(diotCompanyId, diotData?.ejercicio, diotData?.periodo,
    diotData, [isLoadingDiot,isErrorDiot].join('/'));
  const verifyCopy = async (action: () => Promise<boolean>) => {
    if (!diotData || isErrorDiot || isLoadingDiot) return false;
    return await deliver(action) ?? false;
  };
  const copyDiotText = () => verifyCopy(() => copy(diotData!.batchTxtContent, 'diot'));
  const currentRfcs = useMemo(
    () =>
      Array.from(
        new Set(
          (diotData?.rows ?? [])
            .map((r) => r.rfc.trim().toUpperCase())
            .filter((r) => r.length >= 12)
        )
      ).sort(),
    [diotData?.rows]
  );
  const rfcsKey = currentRfcs.join(',');
  const { data: cloud69BRes } = useQuery({
    queryKey: queryKeys.cloud69bCheck(diotCompanyId, rfcsKey),
    queryFn: () => apiClient.checkRfcsAgainstCloud69B(currentRfcs, diotCompanyId),
    enabled: Boolean(diotCompanyId && currentRfcs.length > 0),
    staleTime: 5 * 60_000,
    retry: false
  });

  return {
    isLoadingDiot, diotData, isErrorDiot, onRetryDiot, onExportDiotCsv, onDownloadDiotTxt,
    onClassifySupplier, isReadOnly, toast, is69BModalOpen, setIs69BModalOpen, copyDiotText,
    isCopied, currentRfcs, cloud69BRes, verifyCopy
  };
}

export function DiotDeclaracionTab(props: DiotDeclaracionTabProps) {
  const estado = useDeclaracionDiot(props);
  return <DiotContenido {...estado} />;
}
