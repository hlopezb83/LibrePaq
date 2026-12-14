import { Link } from '@tanstack/react-router';
import { KeyRound, Lock, ArrowLeft, Eye, EyeOff, Loader2 } from 'lucide-react';
import { LibrePaqLogo } from '../components/LibrePaqLogo';
import { AlertBanner, Button, FormField, IconButton, Input, SectionCard } from '../components/ui';
import type { useRestablecerClave } from './ResetPasswordView';
import { SolicitudDeEnlace } from './SolicitudDeEnlace';

export function RestablecerClave(estado: ReturnType<typeof useRestablecerClave>) {
  const {
    password, setPassword, confirmPassword, setConfirmPassword, showPassword, setShowPassword,
    isSubmitting, errorMsg, setErrorMsg, success, checkingSession, hasSession, handleSubmit
  } = estado;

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
          <SolicitudDeEnlace {...estado} />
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
