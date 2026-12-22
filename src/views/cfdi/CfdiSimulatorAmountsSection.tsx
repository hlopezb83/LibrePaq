import { pilot2027 } from '../../shared/pilot2027';
import { FormField, Input, Select } from '../../components/ui';
import type { DofRateLookupResult } from '../../lib/dof-rates';
import type { ForeignNoCfdiMode } from '../../shared/cfdi-xml-foreign';
import type { SimulatorFieldErrors } from './cfdiSimulatorHelpers';

interface CfdiSimulatorAmountsSectionProps {
  requiresReview?: boolean;
  mode: ForeignNoCfdiMode;
  moneda: string;
  onMonedaChange: (cur: string) => void;
  tipoCambio: number;
  tipoCambioDisplay: string;
  dofRateInfo: DofRateLookupResult | null;
  onApplyDofRate: () => void;
  subtotalDisplay: string;
  ivaDisplay: string;
  deductiblePct: number;
  onDeductiblePctChange: (pct: number) => void;
  onDecimalChange: (field: 'tc' | 'subtotal' | 'iva', raw: string) => void;
  onDecimalBlur: (field: 'tc' | 'subtotal' | 'iva') => void;
  fieldErrors: SimulatorFieldErrors;
}

export function CfdiSimulatorAmountsSection({
  requiresReview = pilot2027,
  mode,
  moneda,
  onMonedaChange,
  tipoCambio,
  tipoCambioDisplay,
  dofRateInfo,
  onApplyDofRate,
  subtotalDisplay,
  ivaDisplay,
  deductiblePct,
  onDeductiblePctChange,
  onDecimalChange,
  onDecimalBlur,
  fieldErrors
}: CfdiSimulatorAmountsSectionProps) {
  if (mode !== 'EXTRANJERO') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
        <FormField label="Importe Total (MXN)" htmlFor="foreign-subtotal" required error={fieldErrors.subtotal} className="sm:col-span-6">
          <Input
            id="foreign-subtotal"
            name="subtotal"
            type="text"
            inputMode="decimal"
            required
            value={subtotalDisplay}
            placeholder="0.00"
            onChange={(e) => onDecimalChange('subtotal', e.target.value)}
            onBlur={() => onDecimalBlur('subtotal')}
            aria-invalid={fieldErrors.subtotal ? 'true' : 'false'}
            aria-describedby={fieldErrors.subtotal ? 'foreign-subtotal-error' : undefined}
            className="font-mono tabular-nums text-right"
          />
        </FormField>

        {requiresReview ? <p>Dictamen fiscal pendiente del despacho</p> : <FormField label="% Deducible" htmlFor="foreign-deductible" className="sm:col-span-6">
          <Select
            id="foreign-deductible"
            name="deductiblePct"
            value={deductiblePct}
            onChange={(e) => onDeductiblePctChange(Number(e.target.value))}
            className="font-mono"
          >
            <option value={0}>0% (No Deducible)</option>
            <option value={50}>50%</option>
            <option value={100}>100%</option>
          </Select>
        </FormField>}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-12 gap-3.5">
      <FormField label="Moneda" htmlFor="foreign-moneda" className="col-span-1 sm:col-span-2">
        <Select
          id="foreign-moneda"
          name="moneda"
          value={moneda}
          onChange={(e) => onMonedaChange(e.target.value)}
          className="font-mono"
        >
          <option value="USD">USD</option>
          <option value="EUR">EUR</option>
          <option value="CAD">CAD</option>
          <option value="GBP">GBP</option>
          <option value="MXN">MXN</option>
        </Select>
      </FormField>

      <FormField
        label="Tipo Cambio"
        htmlFor="foreign-tc"
        error={fieldErrors.tipoCambio}
        hint={
          moneda === 'USD' && dofRateInfo
            ? `${dofRateInfo.referenceLabel} · editable`
            : moneda !== 'MXN'
              ? 'TC bancario o equivalencia DOF'
              : undefined
        }
        labelExtra={
          moneda === 'USD' && dofRateInfo && Math.abs(tipoCambio - dofRateInfo.rate) >= 0.0001 ? (
            <button
              type="button"
              onClick={onApplyDofRate}
              className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
            >
              Usar DOF
            </button>
          ) : undefined
        }
        className="col-span-1 sm:col-span-2"
      >
        <Input
          id="foreign-tc"
          name="tipoCambio"
          type="text"
          inputMode="decimal"
          disabled={moneda === 'MXN'}
          value={tipoCambioDisplay}
          placeholder="20.0000"
          onChange={(e) => onDecimalChange('tc', e.target.value)}
          onBlur={() => onDecimalBlur('tc')}
          aria-invalid={fieldErrors.tipoCambio ? 'true' : 'false'}
          aria-describedby={fieldErrors.tipoCambio ? 'foreign-tc-error' : undefined}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label={`Subtotal (${moneda})`} htmlFor="foreign-subtotal" required error={fieldErrors.subtotal} className="col-span-1 sm:col-span-3">
        <Input
          id="foreign-subtotal"
          name="subtotal"
          type="text"
          inputMode="decimal"
          required
          value={subtotalDisplay}
          placeholder="0.00"
          onChange={(e) => onDecimalChange('subtotal', e.target.value)}
          onBlur={() => onDecimalBlur('subtotal')}
          aria-invalid={fieldErrors.subtotal ? 'true' : 'false'}
          aria-describedby={fieldErrors.subtotal ? 'foreign-subtotal-error' : undefined}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="IVA Aduana/Otro" htmlFor="foreign-iva" error={fieldErrors.ivaTrasladado} className="col-span-1 sm:col-span-3">
        <Input
          id="foreign-iva"
          name="ivaTrasladado"
          type="text"
          inputMode="decimal"
          value={ivaDisplay}
          placeholder="0.00"
          onChange={(e) => onDecimalChange('iva', e.target.value)}
          onBlur={() => onDecimalBlur('iva')}
          aria-invalid={fieldErrors.ivaTrasladado ? 'true' : 'false'}
          aria-describedby={fieldErrors.ivaTrasladado ? 'foreign-iva-error' : undefined}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      {requiresReview ? <p>Dictamen fiscal pendiente del despacho</p> : <FormField label="% Deducible" htmlFor="foreign-deductible" className="col-span-2 sm:col-span-2">
        <Select
          id="foreign-deductible"
          name="deductiblePct"
          value={deductiblePct}
          onChange={(e) => onDeductiblePctChange(Number(e.target.value))}
          className="font-mono"
        >
          <option value={100}>100%</option>
          <option value={50}>50%</option>
          <option value={0}>0% (No Ded.)</option>
        </Select>
      </FormField>}
    </div>
  );
}
