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

/** Alerta Art. 69-B CFF + confirmación explícita (solo RECIBIDO con EFOS Presunto). */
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
  return (
    <AlertBanner
      tone="danger"
      icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />}
      title={`${direction === 'EMITIDO' ? 'Receptor' : 'Emisor'} en Lista Negra SAT (Art. 69-B CFF - ${situacionLabel})`}
    >
      El RFC <strong>{rfc}</strong> está catalogado como EFOS por la autoridad fiscal. Los
      comprobantes fiscales presuntamente no producen efectos deducibles ni acreditables.
      {level === 'DEFINITIVO' && ' Contabilización bloqueada (EFOS Definitivo).'}
      {level === 'PRESUNTO' && !canOverride && ' Un CFDI emitido con EFOS Presunto no puede contabilizarse.'}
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
    </AlertBanner>
  );
}
