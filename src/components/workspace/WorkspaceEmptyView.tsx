import { useEffect, useRef } from 'react';
import type { Company } from '../../shared/types';
import { useOptionalAuth } from '../../context/AuthContext';
import { useOptionalUIModal } from '../../context/UIModalContext';
import { buildInboundSupportWhatsAppUrl } from '../../shared/phone-utils';
import { useOptionalCompany, type UserWorkspace } from '../../context/CompanyContext';
import { useWorkspaceEmptyActions } from './useWorkspaceActions';
import { DespachoVacio } from './DespachoVacio';

interface WorkspaceEmptyViewProps {
  workspace: UserWorkspace | null;
  isReadOnly?: boolean;
  onRenameWorkspace: (nextName: string) => Promise<void>;
  onOpenNewCompanyWizard: () => void;
  onCompanyRestored: (companyId: string, company?: Company) => void;
}

export function useDespachoVacio({
  workspace,
  isReadOnly = false,
  onRenameWorkspace,
  onOpenNewCompanyWizard,
  onCompanyRestored
}: WorkspaceEmptyViewProps) {
  const companyCtx = useOptionalCompany();
  const authCtx = useOptionalAuth();
  const uiModalCtx = useOptionalUIModal();
  const user = authCtx?.user ?? null;
  const isGuest = Boolean(authCtx?.isGuest);
  const openWhatsAppOnboarding = uiModalCtx?.openWhatsAppOnboarding;
  const isCreationBlocked = Boolean(isReadOnly || companyCtx?.isReadOnlyClient || companyCtx?.isReadOnlySupportMode);
  const inboundWhatsAppUrl = buildInboundSupportWhatsAppUrl({
    email: user?.email,
    fullName: String(user?.user_metadata?.full_name || ''),
    contextLabel: 'Despacho vacío (0 empresas)'
  });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const renameBtnRef = useRef<HTMLButtonElement>(null);
  const wasEditingNameRef = useRef(false);
  const acciones = useWorkspaceEmptyActions({
    workspace,
    onRenameWorkspace,
    onCompanyRestored
  });
  const { isEditingName } = acciones;

  useEffect(() => {
    if (isEditingName) {
      wasEditingNameRef.current = true;
    } else if (wasEditingNameRef.current) {
      wasEditingNameRef.current = false;
      requestAnimationFrame(() => renameBtnRef.current?.focus());
    }
  }, [isEditingName]);

  return {
    workspace, onOpenNewCompanyWizard, isGuest, openWhatsAppOnboarding, isCreationBlocked,
    inboundWhatsAppUrl, fileInputRef, renameBtnRef, ...acciones
  };
}

export function WorkspaceEmptyView(props: WorkspaceEmptyViewProps) {
  const estado = useDespachoVacio(props);
  return <DespachoVacio {...estado} />;
}
