import { Mail } from 'lucide-react';
import { AlertBanner, Button, FormField, Input } from '../components/ui';
import type { useRestablecerClave } from './ResetPasswordView';
import { c113 } from '../components/ui/cls';

export function SolicitudDeEnlace(estado: ReturnType<typeof useRestablecerClave>) {
  const {
    isSubmitting, errorMsg, setErrorMsg, showRecoveryRequest, setShowRecoveryRequest,
    recoveryEmail, setRecoveryEmail, recoverySent, handleRequestNewLink
  } = estado;
  return (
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
              leftAddon={<Mail className={c113} aria-hidden="true" />}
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
  );
}
