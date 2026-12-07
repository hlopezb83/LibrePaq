import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { KeyRound, Lock, ArrowLeft, Eye, EyeOff, Loader2, Mail } from 'lucide-react';
import { getAuthRecoveryClient } from '../lib/clients/cloud-session.client';
import { translateAuthError } from '../components/auth/authErrorTranslator';
import { LibrePaqLogo } from '../components/LibrePaqLogo';
import { AlertBanner, Button, FormField, IconButton, Input, SectionCard } from '../components/ui';

export function ResetPasswordView() {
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

  return (
    <main className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
      <SectionCard className="w-full max-w-md shadow-xl p-6 sm:p-8" bodyClassName="space-y-5">
        <div className="pb-3 border-b border-slate-100">
          <LibrePaqLogo variant="horizontal" size="sm" theme="light" badge="PRO" />
        </div>

        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
            <KeyRound className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Restablecer Contraseña</h1>
            <p className="text-xs text-slate-600">
              Define una nueva contraseña segura para tu cuenta de LibrePaq Pro.
            </p>
          </div>
        </div>

        {checkingSession ? (
          <div role="status" className="py-6 flex items-center justify-center gap-2 text-xs text-slate-700">
            <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
            <span>Verificando enlace de recuperación...</span>
          </div>
        ) : !hasSession && !success ? (
          <div className="space-y-4">
            <AlertBanner
              tone="warning"
              liveMode="alert"
              title="Tu enlace de recuperación expiró o ya fue utilizado."
            >
              <span className="block mt-0.5 text-amber-900">
                Solicita un nuevo enlace para recibir las instrucciones en tu correo electrónico.
              </span>
            </AlertBanner>

            {recoverySent ? (
              <AlertBanner tone="success" liveMode="status">
                Enlace enviado. Revisa tu bandeja de entrada o carpeta de Spam.
              </AlertBanner>
            ) : showRecoveryRequest ? (
              <form onSubmit={handleRequestNewLink} className="space-y-3">
                {errorMsg && (
                  <div id="recovery-email-error">
                    <AlertBanner tone="danger" liveMode="alert">
                      {errorMsg}
                    </AlertBanner>
                  </div>
                )}
                <FormField label="Correo Electrónico Registrado" htmlFor="recovery-email" required>
                  <Input
                    id="recovery-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    spellCheck={false}
                    aria-invalid={Boolean(errorMsg)}
                    aria-describedby={errorMsg ? 'recovery-email-error' : undefined}
                    value={recoveryEmail}
                    onChange={(e) => {
                      setRecoveryEmail(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    leftAddon={<Mail className="w-4 h-4 text-slate-600" aria-hidden="true" />}
                    placeholder="contador@despacho.mx"
                    className="pl-9 py-2.5 text-sm"
                  />
                </FormField>
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  loading={isSubmitting}
                  className="w-full"
                >
                  {isSubmitting ? 'Enviando enlace...' : 'Enviar nuevo enlace'}
                </Button>
              </form>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="lg"
                onClick={() => setShowRecoveryRequest(true)}
                className="w-full"
              >
                Solicitar nuevo enlace
              </Button>
            )}
          </div>
        ) : success ? (
          <AlertBanner tone="success" liveMode="status" title="¡Contraseña actualizada!">
            <span className="block mt-0.5 text-emerald-900">
              Tu nueva contraseña quedó guardada. Redirigiendo al panel principal...
            </span>
          </AlertBanner>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div id="reset-password-error">
                <AlertBanner tone="danger" liveMode="alert">
                  {errorMsg}
                </AlertBanner>
              </div>
            )}

            <FormField label="Nueva Contraseña (mínimo 6 caracteres)" htmlFor="new-password" required>
              <Input
                id="new-password"
                name="newPassword"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                spellCheck={false}
                aria-invalid={Boolean(errorMsg)}
                aria-describedby={errorMsg ? 'reset-password-error' : undefined}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                leftAddon={<Lock className="w-4 h-4 text-slate-600" aria-hidden="true" />}
                rightAddonInteractive
                rightAddon={
                  <IconButton
                    size="sm"
                    variant="ghost"
                    ariaLabel={showPassword ? 'Ocultar contraseñas' : 'Mostrar contraseñas'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((prev) => !prev)}
                    icon={showPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
                  />
                }
                className="py-2.5 text-sm"
                placeholder="••••••••"
              />
            </FormField>

            <FormField label="Confirmar Nueva Contraseña" htmlFor="confirm-password" required>
              <Input
                id="confirm-password"
                name="confirmPassword"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                spellCheck={false}
                aria-invalid={Boolean(errorMsg)}
                aria-describedby={errorMsg ? 'reset-password-error' : undefined}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                leftAddon={<Lock className="w-4 h-4 text-slate-600" aria-hidden="true" />}
                className="pl-9 py-2.5 text-sm"
                placeholder="••••••••"
              />
            </FormField>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={isSubmitting}
              className="w-full"
            >
              {isSubmitting ? 'Guardando...' : 'Actualizar Contraseña'}
            </Button>
          </form>
        )}

        <div className="pt-2 border-t border-slate-100">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 rounded-md"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Volver al inicio
          </Link>
        </div>
      </SectionCard>
    </main>
  );
}
