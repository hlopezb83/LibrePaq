import { useRef, useState } from 'react';
import type { Company } from '../../shared/types';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import type { User } from '@supabase/supabase-js';
import { useOptionalCompany } from '../../context/CompanyContext';
import { getCompanyInitials } from '../company-switcher/companyThemes';
import { Cabecera } from './Cabecera';

interface AppShellTopHeaderProps {
  workspaceName?: string;
  activeCompany: Company | null;
  currentTheme: { bg: string; text: string; border: string };
  onOpenCompanySwitcher: () => void;
  onOpenNewCompany: () => void;
  onOpenAuth: () => void;
  stepPeriod: (delta: number) => void;
  updatePeriod: (year: number, period: number) => void;
  isPeriodLocked: boolean;
  isTogglingLock: boolean;
  onTogglePeriodLock: (nextLocked: boolean) => void | Promise<unknown>;
  preLockCheck?: import('./PeriodLockConfirmDialog').PreLockCheck;
  pendingCfdisCount?: number;
  unreconciledBankLinesCount?: number;
  isReadOnlyClient?: boolean;
  effectiveCompanyRole?: DespachoRole | 'OWNER' | null;
  user: User | null;
  onSignOut: () => void;
  isSigningOut?: boolean;
}

export function useCabecera({
  workspaceName,
  activeCompany,
  currentTheme,
  onOpenCompanySwitcher,
  onOpenNewCompany,
  onOpenAuth,
  stepPeriod,
  updatePeriod,
  isPeriodLocked,
  isTogglingLock,
  onTogglePeriodLock,
  preLockCheck,
  pendingCfdisCount = 0,
  unreconciledBankLinesCount = 0,
  isReadOnlyClient = false,
  effectiveCompanyRole = null,
  user,
  onSignOut,
  isSigningOut = false
}: AppShellTopHeaderProps) {
  const companyCtx = useOptionalCompany();
  const isReadOnlyBlocked = isReadOnlyClient || Boolean(companyCtx?.isReadOnlySupportMode);
  const lockConfirmDialogRef = useRef<HTMLDialogElement>(null);
  const [isLockConfirmOpen, setIsLockConfirmOpen] = useState(false);
  const canTogglePeriodLock =
    !isReadOnlyBlocked &&
    (effectiveCompanyRole === 'OWNER' ||
      effectiveCompanyRole === 'SOCIO' ||
      effectiveCompanyRole === 'CONTADOR');

  const companyInitials = activeCompany ? getCompanyInitials(activeCompany.name) : '';
  const isConnectedCloudUser = Boolean(user && !user.user_metadata?.is_guest);
  const wsLabel = workspaceName || 'Despacho Contable';
  const wsPrefixMatch = /^(Despacho Contable\s*[—-]\s*)(.+)$/i.exec(wsLabel);
  const lockTitle = !canTogglePeriodLock
    ? 'Solo un Contador o Socio puede bloquear o reabrir periodos fiscales'
    : isTogglingLock
    ? 'Actualizando candado de periodo…'
    : isPeriodLocked
    ? 'Periodo bloqueado contra cambios. Clic para reabrir periodo.'
    : 'Periodo abierto para captura. Clic para bloquear tras presentar declaración mensual.';

  return {
    workspaceName, activeCompany, currentTheme, onOpenCompanySwitcher, onOpenNewCompany,
    onOpenAuth, stepPeriod, updatePeriod, isPeriodLocked, isTogglingLock, onTogglePeriodLock,
    preLockCheck, pendingCfdisCount, unreconciledBankLinesCount, isReadOnlyClient, effectiveCompanyRole,
    user, onSignOut, isSigningOut, isReadOnlyBlocked, lockConfirmDialogRef, isLockConfirmOpen,
    setIsLockConfirmOpen, canTogglePeriodLock, companyInitials, isConnectedCloudUser, wsLabel,
    wsPrefixMatch, lockTitle
  };
}

export function AppShellTopHeader(props: AppShellTopHeaderProps) {
  const estado = useCabecera(props);
  return <Cabecera {...estado} />;
}
