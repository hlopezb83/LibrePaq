import { ShieldAlert } from 'lucide-react';
import { AlertBanner, Checkbox } from '../../components/ui';
import type { EfosLevel } from './cfdiContabilizarOptions';

interface CfdiEfosBannerProps {
  direction: 'EMITIDO' | 'RECIBIDO';
  rfc: string;
  situacionLabel: string;
  level: EfosLevel;
  canOverride: boolean;
  confirmed: boolean;
  onConfirmedChange: (value: boolean) => void;
  disabled?: boolean;
}

/** Alerta Art. 69-B CFF: bloqueo en RECIBIDO y aviso informativo no bloqueante en EMITIDO. */
export function CfdiEfosBanner({
  direction,
  rfc,
  situacionLabel,
  level,
  canOverride,
  confirmed,
  onConfirmedChange,
  disabled = false
}: CfdiEfosBannerProps) {
  const isEmitido = direction === 'EMITIDO';
  return (
    <AlertBanner
      tone={isEmitido ? 'warning' : 'danger'}
      icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />}
      title={
        isEmitido
          ? `Receptor en Lista 69-B SAT (Aviso informativo - ${situacionLabel})`
          : `Emisor en Lista Negra SAT (Art. 69-B CFF - ${situacionLabel})`
      }
    >
      {isEmitido ? (
        <>
          Aviso informativo: el RFC receptor <strong>{rfc}</strong> figura en la Lista 69-B SAT (
          {situacionLabel}). Los comprobantes emitidos nunca se bloquean para contabilización.
        </>
      ) : (
        <>
          El RFC <strong>{rfc}</strong> está catalogado como EFOS por la autoridad fiscal. Los
          comprobantes fiscales presuntamente no producen efectos deducibles ni acreditables.
          {level === 'DEFINITIVO' && ' Contabilización bloqueada (EFOS Definitivo).'}
          {canOverride && (
            <Checkbox
              id="cfdi-allow-efos-69b"
              containerClassName="mt-2"
              checked={confirmed}
              disabled={disabled}
              onChange={onConfirmedChange}
              label="Confirmo que deseo contabilizar este CFDI con EFOS 69-B Presunto"
              description="Se registra bajo mi responsabilidad; el contribuyente puede desvirtuar su situación (Art. 69-B CFF)."
            />
          )}
        </>
      )}
    </AlertBanner>
  );
}
