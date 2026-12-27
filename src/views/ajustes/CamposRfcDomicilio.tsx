import { AlertTriangle, CheckCircle2, Sparkles } from 'lucide-react';
import { Button, FormField, Input, StatusBadge } from '../../components/ui';
import type { AjustesEmpresaTabProps } from './AjustesEmpresaTab';
import { c166, c238 } from '../../components/ui/cls';

type Estado = AjustesEmpresaTabProps;

type Props = {
  estado: Estado;
};

export function CamposRfcDomicilio({
  estado
}: Props) {
  const {
    compRfc, setCompRfc, compCp, setCompCp, isRfcValid, isCpValid, rfcModulo11, isReadOnly
  } = estado;
  return (
    <>
      {/* Grid RFC y Código Postal */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
        <FormField
          htmlFor="set-rfc"
          label="RFC"
          required
          hintId="set-rfc-help"
          hint={`${compRfc.length}/12 PM ó 13 PF ${isRfcValid ? '· Formato SAT válido' : '· Estructura incompleta'}`}
          labelExtra={
            isRfcValid && rfcModulo11 && (rfcModulo11.isValidCheckDigit || rfcModulo11.expectedCheckDigit) ? (
              <div className={c238}>
                {rfcModulo11.isValidCheckDigit ? (
                  <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
                    SAT Módulo 11 OK
                  </StatusBadge>
                ) : (
                  <>
                    <StatusBadge tone="amber" icon={<AlertTriangle className="w-3 h-3" aria-hidden="true" />}>
                      SAT M11: {rfcModulo11.expectedCheckDigit}
                    </StatusBadge>
                    {rfcModulo11.expectedRfc && !isReadOnly && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setCompRfc(rfcModulo11.expectedRfc!)}
                        title={`Corregir dígito verificador SAT a ${rfcModulo11.expectedRfc}`}
                        aria-label={`Corregir dígito verificador del RFC a ${rfcModulo11.expectedRfc}`}
                        leftIcon={<Sparkles className={c166} aria-hidden="true" />}
                        className="bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 py-0.5 px-2"
                      >
                        Corregir
                      </Button>
                    )}
                  </>
                )}
              </div>
            ) : undefined
          }
        >
          <Input
            id="set-rfc"
            name="companyRfc"
            type="text"
            required
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={isReadOnly}
            maxLength={13}
            aria-invalid={!isRfcValid}
            aria-describedby="set-rfc-help"
            value={compRfc}
            onChange={(e) => setCompRfc(e.target.value.toUpperCase().replace(/[^A-Z0-9&Ñ]/g, ''))}
            className={`font-mono font-bold tracking-wider uppercase ${
              isRfcValid
                ? rfcModulo11?.isValidCheckDigit
                  ? 'border-emerald-300 bg-emerald-50/20 text-emerald-900'
                  : 'border-amber-300 bg-amber-50/20 text-slate-900'
                : 'border-amber-300 text-slate-800'
            }`}
            placeholder="BBA830831LJ2"
          />
        </FormField>

        <FormField
          htmlFor="set-cp"
          label="Código Postal Fiscal (CSF)"
          required
          hint={isCpValid ? 'C.P. fiscal de 5 dígitos conforme a CSF' : undefined}
          error={!isCpValid ? `Debe tener 5 dígitos (${compCp.length}/5)` : undefined}
        >
          <Input
            id="set-cp"
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            required
            disabled={isReadOnly}
            pattern="\d{5}"
            maxLength={5}
            aria-invalid={!isCpValid}
            aria-describedby={isCpValid ? 'set-cp-hint' : 'set-cp-error'}
            value={compCp}
            onChange={(e) => setCompCp(e.target.value.replace(/\D/g, ''))}
            className={`font-mono font-bold ${isCpValid ? '' : 'border-red-300 bg-red-50/30'}`}
            placeholder="64000"
          />
        </FormField>
      </div>
    </>
  );
}
