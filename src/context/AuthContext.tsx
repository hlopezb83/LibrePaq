import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import type { User, Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { toast as sonnerToast } from 'sonner';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { setApiAuthUser } from '../lib/api/api-helpers';
import { captureAdAttributionOnLanding, trackAnalyticsEvent } from '../lib/analytics';
import { endSupportSession, setSupportActorAllowed } from '../lib/support-impersonation';
import { resetGuestDemoState } from '../lib/sandbox/guest-demo-store';
import { setGuestDemoMode } from '../lib/sandbox/guest-demo-mode';
import { clearFielStatusCache, purgeLegacyFielLocalStorage } from '../lib/supabase/supabase-fiel-soap';
import { hasPlatformAdminAccess } from '../shared/superadmin';
import type { PlatformRole } from '../shared/admin-types';
import {
  SUPERADMIN_EMAILS,
  GUEST_DEMO_KEY,
  GUEST_DEMO_USER,
  checkIsSuperAdmin,
  fetchUserAccessCheck,
  resolveFallbackPlatformRole
} from './authHelpers';

export { SUPERADMIN_EMAILS, GUEST_DEMO_KEY, GUEST_DEMO_USER, checkIsSuperAdmin };

const SUSPENDED_ACCOUNT_MESSAGE =
  'Tu cuenta ha sido suspendida por un administrador. Contacta a soporte para reactivar tu acceso.';

function notifySuspendedAccount(): void {
  try {
    if (typeof window !== 'undefined') {
      sonnerToast.error('Cuenta suspendida', { description: SUSPENDED_ACCOUNT_MESSAGE, duration: 10000 });
    }
  } catch { /* Ignorar en entornos sin DOM/Toaster */ }
}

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
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [platformRole, setPlatformRole] = useState<PlatformRole>('NONE');
  const [isSuspended, setIsSuspended] = useState(false);
  const [suspendedMessage, setSuspendedMessage] = useState<string | null>(null);
  const authCheckSeqRef = useRef(0);
  const activeUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeUserIdRef.current = user?.id ?? null;
  }, [user?.id]);

  const clearSuspension = useCallback(() => {
    setIsSuspended(false);
    setSuspendedMessage(null);
  }, []);

  const enforceSuspension = useCallback(
    async (client: NonNullable<typeof supabase>) => {
      activeUserIdRef.current = null;
      setGuestDemoMode(false);
      try { localStorage.removeItem(GUEST_DEMO_KEY); } catch { /* Ignorar errores */ }
      setSupportActorAllowed(false);
      endSupportSession();
      setIsSuspended(true);
      setSuspendedMessage(SUSPENDED_ACCOUNT_MESSAGE);
      setPlatformRole('NONE');
      setSession(null);
      setUser(null);
      setApiAuthUser(null);
      queryClient.clear();
      try { await client.auth.signOut(); } catch { /* Ignorar error */ }
      notifySuspendedAccount();
    },
    [queryClient]
  );

  useEffect(() => {
    captureAdAttributionOnLanding();
    purgeLegacyFielLocalStorage();
    const isGuestActive = localStorage.getItem(GUEST_DEMO_KEY) === 'true';

    const activateGuestDemo = () => {
      setSupportActorAllowed(false);
      endSupportSession();
      setGuestDemoMode(true);
      activeUserIdRef.current = GUEST_DEMO_USER.id;
      setPlatformRole('NONE');
      setUser(GUEST_DEMO_USER);
      setApiAuthUser(GUEST_DEMO_USER);
    };

    if (!supabase || !isSupabaseConfigured) {
      if (isGuestActive) activateGuestDemo();
      setPlatformRole('NONE');
      setLoading(false);
      return;
    }

    const client = supabase;
    let isMounted = true;

    const commitSession = (activeSession: Session, role: PlatformRole) => {
      const wasGuest = localStorage.getItem(GUEST_DEMO_KEY) === 'true';
      setGuestDemoMode(false);
      localStorage.removeItem(GUEST_DEMO_KEY);
      const canImpersonate = checkIsSuperAdmin(activeSession.user) || role === 'SUPERADMIN' || role === 'SUPPORT_READONLY';
      setSupportActorAllowed(canImpersonate);
      if (!canImpersonate) {
        endSupportSession();
      }
      if (wasGuest || (activeUserIdRef.current && activeUserIdRef.current !== activeSession.user.id)) {
        queryClient.clear();
      }
      clearSuspension();
      activeUserIdRef.current = activeSession.user.id;
      setPlatformRole(role);
      setSession(activeSession);
      setUser(activeSession.user);
      setApiAuthUser(activeSession.user, activeSession.access_token);
      setLoading(false);
    };

    const applyAuthenticatedSession = async (activeSession: Session, seq: number) => {
      const fallbackRole = resolveFallbackPlatformRole(activeSession.user);
      commitSession(activeSession, fallbackRole);
      const access = await fetchUserAccessCheck(activeSession.user);
      if (!isMounted || seq !== authCheckSeqRef.current) return;
      if (access.suspended) {
        await enforceSuspension(client);
        if (isMounted && seq === authCheckSeqRef.current) setLoading(false);
        return;
      }
      if (access.platformRole !== fallbackRole) {
        setPlatformRole(access.platformRole);
        const canImpersonate = checkIsSuperAdmin(activeSession.user) || access.platformRole === 'SUPERADMIN' || access.platformRole === 'SUPPORT_READONLY';
        setSupportActorAllowed(canImpersonate);
        if (!canImpersonate) endSupportSession();
      }
    };

    const initialSeq = ++authCheckSeqRef.current;
    client.auth
      .getSession()
      .then(async ({ data: { session: initialSession } }) => {
        if (!isMounted || initialSeq !== authCheckSeqRef.current) return;
        if (initialSession?.user && !initialSession.user.user_metadata?.is_guest) {
          await applyAuthenticatedSession(initialSession, initialSeq);
          return;
        }
        if (initialSession?.user) {
          commitSession(initialSession, 'NONE');
          return;
        }
        if (isGuestActive) activateGuestDemo();
        setLoading(false);
      })
      .catch((err) => {
        console.error('[AuthContext] Error al recuperar sesión inicial:', err);
        if (!isMounted || initialSeq !== authCheckSeqRef.current) return;
        if (isGuestActive) activateGuestDemo();
        setLoading(false);
      });

    const { data: { subscription } } = client.auth.onAuthStateChange((event, nextSession) => {
      const seq = ++authCheckSeqRef.current;
      if (nextSession?.user && !nextSession.user.user_metadata?.is_guest) {
        const userChanged = nextSession.user.id !== activeUserIdRef.current;
        if (event !== 'TOKEN_REFRESHED' && (userChanged || activeUserIdRef.current === null)) {
          setLoading(true);
        }
        setTimeout(() => {
          if (!isMounted || seq !== authCheckSeqRef.current) return;
          void applyAuthenticatedSession(nextSession, seq).catch(() => {
            if (isMounted && seq === authCheckSeqRef.current) setLoading(false);
          });
        }, 0);
        return;
      }

      if (nextSession?.user) {
        commitSession(nextSession, 'NONE');
        return;
      }
      if (localStorage.getItem(GUEST_DEMO_KEY) === 'true') {
        activateGuestDemo();
      } else if (event === 'SIGNED_OUT') {
        setGuestDemoMode(false);
        setSupportActorAllowed(null);
        endSupportSession();
        activeUserIdRef.current = null;
        setPlatformRole('NONE');
        setSession(null);
        setUser(null);
        setApiAuthUser(null);
        queryClient.clear();
      }
      setLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [queryClient, enforceSuspension, clearSuspension]);

  const startGuestDemo = useCallback(async () => {
    authCheckSeqRef.current += 1;
    clearSuspension();
    setSupportActorAllowed(false);
    endSupportSession();
    resetGuestDemoState();
    setGuestDemoMode(true);
    localStorage.setItem(GUEST_DEMO_KEY, 'true');
    activeUserIdRef.current = GUEST_DEMO_USER.id;
    setPlatformRole('NONE');
    setUser(GUEST_DEMO_USER);
    setApiAuthUser(GUEST_DEMO_USER);
    void queryClient.invalidateQueries({ queryKey: ['companies'] });
    trackAnalyticsEvent('start_guest_demo', { location: 'landing' });
  }, [queryClient, clearSuspension]);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    if (!supabase) return { error: new Error('Supabase no está configurado') };
    clearSuspension();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error };
  }, [clearSuspension]);

  const signUpWithEmail = useCallback(async (email: string, password: string, fullName?: string) => {
    if (!supabase) return { error: new Error('Supabase no está configurado') };
    clearSuspension();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${window.location.origin}/`, data: { full_name: fullName || email.split('@')[0] } }
    });
    return { data, error };
  }, [clearSuspension]);

  const signInWithGoogle = useCallback(async () => {
    if (!supabase) return { error: new Error('Supabase no está configurado') };
    clearSuspension();
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
    return { error };
  }, [clearSuspension]);

  const signOut = useCallback(async () => {
    authCheckSeqRef.current += 1;
    const wasGuestDemo =
      localStorage.getItem(GUEST_DEMO_KEY) === 'true' ||
      activeUserIdRef.current === GUEST_DEMO_USER.id;

    clearSuspension();
    setGuestDemoMode(false);
    localStorage.removeItem(GUEST_DEMO_KEY);
    setSupportActorAllowed(null);
    endSupportSession();
    try {
      purgeLegacyFielLocalStorage();
      clearFielStatusCache();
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

    if (supabase) {
      try {
        if (!wasGuestDemo) {
          await supabase.auth.signOut();
        } else {
          const { data } = await supabase.auth.getSession();
          if (data.session) await supabase.auth.signOut();
        }
      } catch {
        /* Ignorar errores de red al cerrar sesión */
      }
    }
    return { error: null };
  }, [queryClient, clearSuspension]);

  const resetPassword = useCallback(async (email: string) => {
    if (!supabase) return { error: new Error('Supabase no está configurado') };
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` });
    return { error };
  }, []);

  const isSuperAdmin = useMemo(() => checkIsSuperAdmin(user) || platformRole === 'SUPERADMIN', [user, platformRole]);
  const hasAdminAccess = useMemo(() => isSuperAdmin || hasPlatformAdminAccess(platformRole), [isSuperAdmin, platformRole]);
  const canUseSupportImpersonation = useMemo(
    () => isSuperAdmin || platformRole === 'SUPERADMIN' || platformRole === 'SUPPORT_READONLY',
    [isSuperAdmin, platformRole]
  );
  const isGuest = useMemo(() => Boolean(user?.user_metadata?.is_guest), [user]);

  const value = useMemo(
    () => ({
      user, session, loading, isConfigured: isSupabaseConfigured,
      isSuperAdmin, platformRole, hasAdminAccess, canUseSupportImpersonation, isGuest, isSuspended, suspendedMessage,
      startGuestDemo, signInWithEmail, signUpWithEmail, signInWithGoogle, signOut, resetPassword
    }),
    [user, session, loading, isSuperAdmin, platformRole, hasAdminAccess, canUseSupportImpersonation, isGuest, isSuspended, suspendedMessage, startGuestDemo, signInWithEmail, signUpWithEmail, signInWithGoogle, signOut, resetPassword]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth debe utilizarse dentro de un AuthProvider');
  return context;
}
