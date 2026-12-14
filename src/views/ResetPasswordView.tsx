import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { getAuthRecoveryClient } from '../lib/cloud-session';
import { translateAuthError } from '../components/auth/authErrorTranslator';
import { RestablecerClave } from './RestablecerClave';

export function useRestablecerClave() {
  const navigate = useNavigate();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [hasSession, setHasSession] = useState(true);
  const [showRecoveryRequest, setShowRecoveryRequest] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoverySent, setRecoverySent] = useState(false);

  useEffect(() => {
    let mounted = true;
    const authClient = getAuthRecoveryClient();
    if (!authClient) {
      setCheckingSession(false);
      setHasSession(false);
      return;
    }

    const hasAuthParams =
      typeof window !== 'undefined' &&
      (window.location.search.includes('code=') ||
        window.location.hash.includes('access_token=') ||
        window.location.hash.includes('type=recovery'));

    const { data: { subscription } } = authClient.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      if ((event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') && nextSession) {
        setHasSession(true);
        setCheckingSession(false);
        setErrorMsg(null);
      } else if (event === 'SIGNED_OUT') {
        setHasSession(false);
      }
    });

    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    void authClient.getSession().then(({ data }) => {
      if (!mounted) return;
      if (data.session) {
        setHasSession(true);
        setCheckingSession(false);
      } else if (hasAuthParams) {
        fallbackTimer = setTimeout(() => {
          const retryAuth = getAuthRecoveryClient();
          if (!mounted || !retryAuth) return;
          void retryAuth.getSession().then(({ data: retryData }) => {
            if (!mounted) return;
            setHasSession(Boolean(retryData.session));
            setCheckingSession(false);
          });
        }, 2500);
      } else {
        setHasSession(false);
        setCheckingSession(false);
      }
    });

    return () => {
      mounted = false;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
      subscription.unsubscribe();
    };
  }, []);

  const handleRequestNewLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const authClient = getAuthRecoveryClient();
    if (!authClient || !recoveryEmail.trim()) return;
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const { error } = await authClient.resetPasswordForEmail(recoveryEmail.trim(), {
        redirectTo: `${window.location.origin}/reset-password`
      });
      if (error) {
        setErrorMsg(translateAuthError(error.message));
        return;
      }
      setRecoverySent(true);
    } catch (err: unknown) {
      setErrorMsg(translateAuthError(err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (password.length < 6) {
      setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Las contraseñas no coinciden.');
      return;
    }
    const authClient = getAuthRecoveryClient();
    if (!authClient) {
      setErrorMsg('El servicio de acceso en la nube no está disponible en este momento.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { error } = await authClient.updateUser({ password });
      if (error) {
        setErrorMsg(translateAuthError(error.message));
        return;
      }
      setSuccess(true);
      redirectTimerRef.current = setTimeout(() => {
        void navigate({ to: '/' });
      }, 1800);
    } catch (err: unknown) {
      setErrorMsg(translateAuthError(err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    password, setPassword, confirmPassword, setConfirmPassword, showPassword, setShowPassword,
    isSubmitting, errorMsg, setErrorMsg, success, checkingSession, hasSession,
    showRecoveryRequest, setShowRecoveryRequest, recoveryEmail, setRecoveryEmail,
    recoverySent, handleRequestNewLink, handleSubmit
  };
}

export function ResetPasswordView() {
  const estado = useRestablecerClave();
  return <RestablecerClave {...estado} />;
}
