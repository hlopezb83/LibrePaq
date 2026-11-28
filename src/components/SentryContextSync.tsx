import { useEffect } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { setSentryAppContext } from '../lib/sentry';

export function SentryContextSync() {
  const { user, isGuest, platformRole } = useAuth();
  const { effectiveCompanyRole } = useCompany();
  const pathname = useRouterState({
    select: (state) => state.location.pathname
  });

  useEffect(() => {
    setSentryAppContext({
      userId: user?.id ?? null,
      isGuest,
      effectiveRole: effectiveCompanyRole ?? null,
      platformRole,
      pathname
    });
  }, [user?.id, isGuest, effectiveCompanyRole, platformRole, pathname]);

  return null;
}
