import { readStorageItem, removeStorageItem, writeStorageItem } from '../lib/storage';
import React, { createContext, useContext, useCallback, useMemo } from 'react';
import type { User, Session } from '@supabase/supabase-js';
import { clearCloudFielClientState, isCloudAuthConfigured, resetCloudPasswordForEmail, signInCloudWithEmail, signInCloudWithGoogle, signOutCloudSession, signUpCloudWithEmail } from '../lib/cloud-auth';
import { setApiAuthUser } from '../lib/api/api-helpers';
import { trackAnalyticsEvent } from '../lib/analytics';
import { endSupportSession, setSupportActorAllowed } from '../lib/support-impersonation';
import { resetGuestDemoState } from '../lib/sandbox/guest-demo-store';
import { setGuestDemoMode } from '../lib/sandbox/guest-demo-mode';
import { hasPlatformAdminAccess } from '../shared/superadmin';
import type { PlatformRole } from '../shared/admin-types';
import { GUEST_DEMO_KEY, GUEST_DEMO_USER, checkIsSuperAdmin } from './authHelpers';
import { useSesionVerificada } from './useSesionVerificada';

export { GUEST_DEMO_KEY, GUEST_DEMO_USER, checkIsSuperAdmin };
interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isConfigured: boolean;
  isSuperAdmin: boolean;
  platformRole: PlatformRole;
  hasAdminAccess: boolean;
  canUseSupportImpersonation: boolean;
  isGuest: boolean;
  isSuspended: boolean;
  suspendedMessage: string | null;
  startGuestDemo: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUpWithEmail: (
    email: string,
    password: string,
    fullName?: string
  ) => Promise<{ error: Error | null; data?: { user: User | null; session?: Session | null } }>;
  signInWithGoogle: () => Promise<{ error: Error | null }>;
  signOut: () => Promise<{ error: Error | null }>;
  resetPassword: (email: string) => Promise<{ error: Error | null }>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const {
    queryClient, user, setUser, session, setSession, loading, platformRole, setPlatformRole,
    isSuspended, suspendedMessage, authCheckSeqRef, activeUserIdRef, clearSuspension
  } = useSesionVerificada();

  const startGuestDemo = useCallback(async () => {
    authCheckSeqRef.current += 1;
    clearSuspension();
    setSupportActorAllowed(false);
    endSupportSession();
    resetGuestDemoState();
    setGuestDemoMode(true);
    writeStorageItem(GUEST_DEMO_KEY, 'true');
    activeUserIdRef.current = GUEST_DEMO_USER.id;
    setPlatformRole('NONE');
    setUser(GUEST_DEMO_USER);
    setApiAuthUser(GUEST_DEMO_USER);
    void queryClient.invalidateQueries({ queryKey: ['companies'] });
    trackAnalyticsEvent('start_guest_demo', { location: 'landing' });
  }, [queryClient, clearSuspension]);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    clearSuspension();
    return signInCloudWithEmail(email, password);
  }, [clearSuspension]);

  const signUpWithEmail = useCallback(async (email: string, password: string, fullName?: string) => {
    clearSuspension();
    return signUpCloudWithEmail(email, password, fullName);
  }, [clearSuspension]);

  const signInWithGoogle = useCallback(async () => {
    clearSuspension();
    return signInCloudWithGoogle();
  }, [clearSuspension]);

  const signOut = useCallback(async () => {
    authCheckSeqRef.current += 1;
    const wasGuestDemo =
      readStorageItem(GUEST_DEMO_KEY) === 'true' ||
      activeUserIdRef.current === GUEST_DEMO_USER.id;

    clearSuspension();
    setGuestDemoMode(false);
    removeStorageItem(GUEST_DEMO_KEY);
    setSupportActorAllowed(null);
    endSupportSession();
    try {
      clearCloudFielClientState();
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith('librepaq_') && key !== 'librepaq_theme') localStorage.removeItem(key);
      }
      if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
    } catch { /* Ignore storage errors in restricted contexts */ }

    await queryClient.cancelQueries();
    activeUserIdRef.current = null;
    setPlatformRole('NONE');
    setUser(null);
    setSession(null);
    setApiAuthUser(null);
    queryClient.clear();

    try {
      await signOutCloudSession({ onlyIfSessionExists: wasGuestDemo });
    } catch {
      /* Ignorar errores de red al cerrar sesión */
    }
    return { error: null };
  }, [queryClient, clearSuspension]);

  const resetPassword = useCallback((email: string) => resetCloudPasswordForEmail(email), []);

  const isSuperAdmin = useMemo(() => checkIsSuperAdmin(user) || platformRole === 'SUPERADMIN', [user, platformRole]);
  const hasAdminAccess = useMemo(() => isSuperAdmin || hasPlatformAdminAccess(platformRole), [isSuperAdmin, platformRole]);
  const canUseSupportImpersonation = useMemo(
    () => isSuperAdmin || platformRole === 'SUPERADMIN' || platformRole === 'SUPPORT_READONLY',
    [isSuperAdmin, platformRole]
  );
  const isGuest = useMemo(() => Boolean(user?.user_metadata?.is_guest), [user]);

  const value = useMemo(
    () => ({
      user, session, loading, isConfigured: isCloudAuthConfigured,
      isSuperAdmin, platformRole, hasAdminAccess, canUseSupportImpersonation, isGuest, isSuspended, suspendedMessage,
      startGuestDemo, signInWithEmail, signUpWithEmail, signInWithGoogle, signOut, resetPassword
    }),
    [user, session, loading, isSuperAdmin, platformRole, hasAdminAccess, canUseSupportImpersonation, isGuest, isSuspended, suspendedMessage, startGuestDemo, signInWithEmail, signUpWithEmail, signInWithGoogle, signOut, resetPassword]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useOptionalAuth(): AuthContextType | null {
  return useContext(AuthContext);
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth debe utilizarse dentro de un AuthProvider');
  return context;
}

export function useSignOut(signOut: AuthContextType['signOut']) {
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const handleSignOut = useCallback(async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      setIsSigningOut(false);
    }
  }, [isSigningOut, signOut]);
  return { isSigningOut, handleSignOut };
}
