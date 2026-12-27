import { Button } from '../../components/ui';
import type { ForeignReceiptPreset } from './useCfdiSimulatorForm';
import { c39 } from '../../components/ui/cls';

interface CfdiSimulatorHeaderProps {
  onApplyPreset: (preset: ForeignReceiptPreset) => void;
}

export function CfdiSimulatorHeader({ onApplyPreset }: CfdiSimulatorHeaderProps) {
  return (
    <div className={c39}>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => onApplyPreset('FOREIGN_USD')}
      >
        1. Factura Extranjero USD (Software / Cloud)
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => onApplyPreset('FOREIGN_EUR')}
      >
        2. Servicio Extranjero EUR
      </Button>
      <Button
        type="button"
        variant="danger-outline"
        size="sm"
        onClick={() => onApplyPreset('NO_CFDI')}
      >
        3. Gasto Sin CFDI (No Deducible)
      </Button>
    </div>
  );
}
