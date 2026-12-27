import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { Button, FormField, IconButton, Input } from '../../../components/ui';
import type { useFormularioCertificado } from './SatFielCredentialsCard';
import { c24 } from '../../../components/ui/cls';

type Estado = ReturnType<typeof useFormularioCertificado>;

type Props = {
  estado: Estado;
};

export function AccionesCertificado({
  estado
}: Props) {
  const {
    passphrase, setPassphrase, saveFielMutation, isReadOnlyClient, showPassword,
    setShowPassword, isSubmitDisabled, saveDisabledReason
  } = estado;
  return (
    <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
      <FormField
        label={
          <>
            Contraseña de Clave Privada (<code>.key</code>)
          </>
        }
        htmlFor="fiel-passphrase"
        required
        className="flex-1"
      >
        <div className="relative">
          <Input
            id="fiel-passphrase"
            name="fielPassphrase"
            type={showPassword ? 'text' : 'password'}
            autoComplete="off"
            spellCheck={false}
            required
            disabled={isReadOnlyClient}
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Contraseña de tu e.firma SAT..."
            leftAddon={<Lock className={c24} aria-hidden="true" />}
            className="pr-10 font-mono"
          />
          <IconButton
            size="sm"
            variant="ghost"
            disabled={isReadOnlyClient}
            aria-pressed={showPassword}
            title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            onClick={() => setShowPassword(!showPassword)}
            ariaLabel={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
            className="absolute right-1.5 top-1/2 -translate-y-1/2"
            icon={showPassword ? <EyeOff className="w-3.5 h-3.5" aria-hidden="true" /> : <Eye className="w-3.5 h-3.5" aria-hidden="true" />}
          />
        </div>
      </FormField>

      <Button
        type="submit"
        variant="primary"
        size="lg"
        loading={saveFielMutation.isPending}
        disabled={isSubmitDisabled}
        title={saveDisabledReason}
        leftIcon={<ShieldCheck className="w-4 h-4" aria-hidden="true" />}
      >
        {saveFielMutation.isPending ? 'Validando e.firma...' : 'Validar y Guardar e.firma'}
      </Button>
    </div>
  );
}
