import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useAuth } from '../../context/AuthContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { trackAnalyticsEvent, trackDirectGoogleAdsSignupConversion } from '../../lib/analytics';
import { inferAuthErrorTarget, type AuthErrorTarget } from './AuthCredentialsForm';
import { translateAuthError } from './authErrorTranslator';
import { PanelDeAcceso } from './PanelDeAcceso';

export interface AuthModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen?: boolean;
  initialMode?: 'signin' | 'signup';
  onClose?: () => void;
}

export function useInicioSesion({ dialogRef, isOpen = false, initialMode = 'signup', onClose }: AuthModalProps) {
  const { user, isGuest, signInWithEmail, signUpWithEmail, signInWithGoogle, signOut, resetPassword } =
    useAuth();
  const navigate = useNavigate();
  const currentPath = useRouterState({ select: (s) => s.location.pathname });
  const hasActiveAccountSession = Boolean(user && !isGuest);

  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [errorTarget, setErrorTarget] = useState<AuthErrorTarget>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submitLock = useSubmitLock();

  const clearPendingCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearPendingCloseTimer, [clearPendingCloseTimer]);

  useEffect(() => {
    setMode(initialMode);
    setMessage(null);
    setErrorTarget(null);
  }, [initialMode]);

  const resetModalState = useCallback(() => {
    clearPendingCloseTimer();
    setMode(initialMode);
    setPassword('');
    setShowPassword(false);
    setMessage(null);
    setErrorTarget(null);
  }, [clearPendingCloseTimer, initialMode]);

  useEffect(() => {
    if (!isOpen) {
      resetModalState();
    }
  }, [isOpen, resetModalState]);

  const handleClose = useCallback(() => {
    resetModalState();
    onClose?.();
  }, [onClose, resetModalState]);

  const setErrorMessage = (rawError: string) => {
    const text = translateAuthError(rawError);
    setMessage({ type: 'error', text });
    setErrorTarget(inferAuthErrorTarget(text));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.isLocked()) return;
    setMessage(null);
    setErrorTarget(null);

    if (mode === 'signup' && fullName.trim().length < 2) {
      setMessage({ type: 'error', text: 'Ingresa tu nombre o el de tu despacho contable.' });
      setErrorTarget('fullname');
      return;
    }

    await submitLock.runLocked(async () => {
      setLoading(true);
      try {
        if (mode === 'signin') {
          const { error } = await signInWithEmail(email, password);
          if (error) {
            setErrorMessage(error.message);
          } else {
            trackAnalyticsEvent('login', { method: 'email' });
            setMessage({ type: 'success', text: 'Sesión iniciada con éxito. Abriendo tu despacho...' });
            clearPendingCloseTimer();
            closeTimerRef.current = setTimeout(() => {
              closeTimerRef.current = null;
              handleClose();
              if (currentPath === '/landing') void navigate({ to: '/' });
            }, 350);
          }
        } else if (mode === 'signup') {
          const { data, error } = await signUpWithEmail(email, password, fullName);
          if (error) {
            setErrorMessage(error.message);
          } else if (data?.session) {
            trackAnalyticsEvent('sign_up_submitted', { method: 'email', auto_confirmed: true });
            trackDirectGoogleAdsSignupConversion('email_signup');
            setMessage({ type: 'success', text: '¡Cuenta creada con éxito! Abriendo tu despacho...' });
            clearPendingCloseTimer();
            closeTimerRef.current = setTimeout(() => {
              closeTimerRef.current = null;
              handleClose();
              if (currentPath === '/landing') void navigate({ to: '/' });
            }, 350);
          } else {
            trackAnalyticsEvent('sign_up_submitted', { method: 'email', auto_confirmed: false });
            trackDirectGoogleAdsSignupConversion('email_pending_confirm');
            setMessage({
              type: 'success',
              text: 'Cuenta creada. Revisa tu bandeja de entrada o spam para confirmar tu correo.'
            });
          }
        } else if (mode === 'forgot') {
          const { error } = await resetPassword(email);
          if (error) {
            setErrorMessage(error.message);
          } else {
            trackAnalyticsEvent('reset_password_request', { method: 'email' });
            setMessage({
              type: 'success',
              text: 'Enlace enviado. Revisa tu bandeja de entrada o spam para restablecer tu contraseña.'
            });
          }
        }
      } catch (err: unknown) {
        const raw = err instanceof Error ? err.message : 'Error al procesar la solicitud';
        setErrorMessage(raw);
      } finally {
        setLoading(false);
      }
    });
  };

  const handleGoogleSignIn = async () => {
    await submitLock.runLocked(async () => {
      setMessage(null);
      setErrorTarget(null);
      setLoading(true);
      trackAnalyticsEvent('auth_oauth_start', { method: 'google_oauth', intent: mode });
      try {
        const { error } = await signInWithGoogle();
        if (error) setErrorMessage(error.message);
      } catch (err: unknown) {
        const raw = err instanceof Error ? err.message : 'Error al conectar con Google';
        setErrorMessage(raw);
      } finally {
        setLoading(false);
      }
    });
  };

  const handleSignOut = async () => {
    await submitLock.runLocked(async () => {
      setLoading(true);
      try {
        await signOut();
      } finally {
        setLoading(false);
        handleClose();
      }
    });
  };

  return {
    dialogRef, isOpen, user, navigate, currentPath, hasActiveAccountSession, mode, setMode,
    email, setEmail, password, setPassword, fullName, setFullName, showPassword,
    setShowPassword, loading, message, setMessage, errorTarget, setErrorTarget, handleClose,
    handleSubmit, handleGoogleSignIn, handleSignOut
  };
}

export function AuthModal(props: AuthModalProps) {
  const estado = useInicioSesion(props);
  return <PanelDeAcceso {...estado} />;
}

export default AuthModal;
