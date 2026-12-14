import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { readSearchParam } from '../../routerSearchSchemas';
import type { QueryClient } from '@tanstack/react-query';
import { cloudAdminAvailable, cloudSupportSession } from '../../lib/librecarga/admin';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { endSupportSession } from '../../lib/support-impersonation';
import type { SupportImpersonationSession } from '../../shared/admin-types';

interface UseSupportModeExitParams {
  supportSession: SupportImpersonationSession | null;
  isReadOnlySupportMode: boolean;
  currentPath: string;
  authLoading: boolean;
  queryClient: QueryClient;
  navigateToCompanies: () => void;
}

/**
 * Encapsula la salida manual y automática del Modo Soporte cuando el administrador
 * regresa a /admin, evitando bucles infinitos o doble registro de auditoría.
 */
export function useSupportModeExit({
  supportSession,
  isReadOnlySupportMode,
  currentPath,
  authLoading,
  queryClient,
  navigateToCompanies
}: UseSupportModeExitParams) {
  const toast = useToast();
  const visitingIntegrations = useRouterState({ select: s => readSearchParam(s.location.search, 'tab') === 'integrations' });
  const [isExitingSupport, setIsExitingSupport] = useState(false);
  const exitingSupportRef = useRef(false);
  const prevPathRef = useRef<string | null>(null);
  const autoEndedSupportKeyRef = useRef<string | null>(null);
  const wasNullOnAdminRef = useRef(false);

  const exitSupportMode = useCallback(
    async (redirectToCompanies: boolean) => {
      if (!supportSession || exitingSupportRef.current) return;
      exitingSupportRef.current = true;
      setIsExitingSupport(true);
      try {
        if (cloudAdminAvailable()) {
          await cloudSupportSession('end', supportSession.companyId);
        } else await apiClient.recordAdminAuditLog({
          action: 'END_SUPPORT_IMPERSONATION',
          targetType: 'company',
          targetId: supportSession.companyId,
          metadata: { rfc: supportSession.companyRfc, name: supportSession.companyName }
        });
      } catch {
        if (cloudAdminAvailable()) {
          toast.error('No se pudo cerrar Modo Soporte', 'Sigue activo. Revisa tu conexión y vuelve a salir.');
          return;
        }
      } finally {
        exitingSupportRef.current = false;
        setIsExitingSupport(false);
      }
      endSupportSession();
      queryClient.removeQueries({
        predicate: (query) => !String(query.queryKey[0] ?? '').startsWith('admin-')
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs-paginated'] });
      if (redirectToCompanies) navigateToCompanies();
    },
    [supportSession, queryClient, navigateToCompanies, toast]
  );

  const handleExitSupportMode = useCallback(() => exitSupportMode(true), [exitSupportMode]);

  useEffect(() => {
    // Un enlace al panel técnico nunca debe poner fin al soporte de forma implícita.
    if (authLoading || visitingIntegrations) return;
    const prevPath = prevPathRef.current;
    prevPathRef.current = currentPath;
    if (!currentPath.startsWith('/admin')) {
      autoEndedSupportKeyRef.current = null;
      wasNullOnAdminRef.current = false;
      return;
    }
    if (!supportSession) {
      wasNullOnAdminRef.current = true;
      return;
    }
    if (!isReadOnlySupportMode || exitingSupportRef.current) return;
    if (prevPath?.startsWith('/admin') && wasNullOnAdminRef.current) return;
    const sessionKey = `${supportSession.companyId}:${supportSession.startedAt}`;
    if (autoEndedSupportKeyRef.current === sessionKey) return;
    autoEndedSupportKeyRef.current = sessionKey;
    void exitSupportMode(false);
  }, [authLoading, currentPath, isReadOnlySupportMode, supportSession, exitSupportMode, visitingIntegrations]);

  return { isExitingSupport, handleExitSupportMode };
}
