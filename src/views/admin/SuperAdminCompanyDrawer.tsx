import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useSupportSession } from '../../lib/support-impersonation';
import { useQuery } from '@tanstack/react-query';
import { FileCode2, Landmark, Layers, ReceiptText } from 'lucide-react';
import { apiClient } from '../../lib/api-client';
import type { PlatformRole } from '../../shared/admin-types';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { companyFielStatus } from './adminCompaniesHelpers';
import { DetalleEmpresa } from './DetalleEmpresa';

interface SuperAdminCompanyDrawerProps {
  companyId: string | null;
  platformRole?: PlatformRole;
  workspaceIdHint?: string;
  onClose: () => void;
  onDeleteCompany?: (companyId: string) => Promise<void> | void;
  isDeletingCompany?: boolean;
}

export function useDetalleEmpresa({
  companyId,
  platformRole = 'NONE',
  workspaceIdHint,
  onClose,
  onDeleteCompany,
  isDeletingCompany = false
}: SuperAdminCompanyDrawerProps) {
  const navigate = useNavigate();
  const support = useSupportSession();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { copiedKey, copy, reset: resetCopy } = useCopyToClipboard<'rfc' | 'fiel'>();
  const [quotaState, setQuotaState] = useState<{ isDirty: boolean; isSaving: boolean }>({ isDirty: false, isSaving: false });
  const [confirmDiscardQuota, setConfirmDiscardQuota] = useState(false);
  const [enteringSupport, setEnteringSupport] = useState(false);
  const busy = isDeletingCompany || quotaState.isSaving || enteringSupport;

  const handleQuotaState = useCallback((next: { isDirty: boolean; isSaving: boolean }) => {
    setQuotaState(next);
    if (!next.isDirty || next.isSaving) setConfirmDiscardQuota(false);
  }, []);

  useEffect(() => {
    resetCopy();
    setEnteringSupport(false);
    setQuotaState({ isDirty: false, isSaving: false });
    setConfirmDiscardQuota(false);
  }, [companyId, resetCopy]);

  const handleSafeClose = () => {
    if (busy) return;
    if (quotaState.isDirty) {
      setConfirmDiscardQuota(true);
      return;
    }
    setConfirmDiscardQuota(false);
    onClose();
  };

  const { data: detail, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin-company-detail', companyId],
    queryFn: () => apiClient.getAdminCompanyDetail(companyId!),
    enabled: Boolean(companyId)
  });

  const canUseSupportImpersonation = platformRole === 'SUPERADMIN' || platformRole === 'SUPPORT_READONLY';
  const fiel = companyFielStatus(detail ?? {});

  const resolvedWsId =
    detail?.company.userWorkspaceId ||
    workspaceIdHint ||
    (detail?.company.userId ? `ws_${detail.company.userId.slice(0, 8)}` : '');
  const stats = detail
    ? [
        { label: 'Cuentas', value: detail.accountsCount, icon: <Layers className="w-3.5 h-3.5" aria-hidden="true" /> },
        { label: 'Pólizas', value: detail.polizasCount, icon: <ReceiptText className="w-3.5 h-3.5" aria-hidden="true" /> },
        { label: 'CFDIs', value: detail.cfdisCount, icon: <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" /> },
        { label: 'Mov. Bancarios', value: detail.bankLinesCount, icon: <Landmark className="w-3.5 h-3.5" aria-hidden="true" /> }
      ]
    : [];

  return {
    companyId, platformRole, onClose, onDeleteCompany, isDeletingCompany, navigate, support,
    dialogRef, copiedKey, copy, quotaState, confirmDiscardQuota, setConfirmDiscardQuota,
    enteringSupport, setEnteringSupport, busy, handleQuotaState, handleSafeClose, detail,
    isLoading, isError, refetch, canUseSupportImpersonation, fiel, resolvedWsId, stats
  };
}

export function SuperAdminCompanyDrawer(props: SuperAdminCompanyDrawerProps) {
  const estado = useDetalleEmpresa(props);
  return <DetalleEmpresa {...estado} />;
}
