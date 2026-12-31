import { pilot2027 } from '../../shared/pilot2027';
import { FormField, Input, Select } from '../../components/ui';
import type { DofRateLookupResult } from '../../lib/dof-rates';
import type { ForeignNoCfdiMode } from '../../shared/cfdi-xml-foreign';
import { SIMULATOR_FIELD_IDS, type SimulatorFieldErrors } from './cfdiSimulatorHelpers';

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
  const foreign = mode === 'EXTRANJERO';

  function decimal(name: 'tipoCambio' | 'subtotal' | 'ivaTrasladado', value: string) {
    const id = SIMULATOR_FIELD_IDS[name];
    const field = name === 'tipoCambio' ? 'tc' : name === 'ivaTrasladado' ? 'iva' : 'subtotal';
    const error = fieldErrors[name];
    return (
      <Input
        id={id}
        name={name}
        type="text"
        inputMode="decimal"
        disabled={field === 'tc' && moneda === 'MXN'}
        required={field === 'subtotal'}
        value={value}
        placeholder={field === 'tc' ? '20.0000' : '0.00'}
        onChange={(e) => onDecimalChange(field, e.target.value)}
        onBlur={() => onDecimalBlur(field)}
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby={error ? `${id}-error` : undefined}
        className="font-mono tabular-nums text-right"
      />
    );
  }

  const subtotal = (
    <FormField
      label={foreign ? `Subtotal (${moneda})` : 'Importe Total (MXN)'}
      htmlFor={SIMULATOR_FIELD_IDS.subtotal}
      required
      error={fieldErrors.subtotal}
      className={foreign ? 'col-span-1 sm:col-span-3' : 'sm:col-span-6'}
    >
      {decimal('subtotal', subtotalDisplay)}
    </FormField>
  );

  const deductible = requiresReview ? <p>Dictamen fiscal pendiente del despacho</p> : (
    <FormField label="% Deducible" htmlFor="foreign-deductible" className={foreign ? 'col-span-2 sm:col-span-2' : 'sm:col-span-6'}>
      <Select
        id="foreign-deductible"
        name="deductiblePct"
        value={deductiblePct}
        onChange={(e) => onDeductiblePctChange(Number(e.target.value))}
        className="font-mono"
      >
        {(foreign ? [100, 50, 0] : [0, 50, 100]).map(pct => (
          <option key={pct} value={pct}>
            {pct ? `${pct}%` : foreign ? '0% (No Ded.)' : '0% (No Deducible)'}
          </option>
        ))}
      </Select>
    </FormField>
  );

  if (!foreign) {
    return <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">{subtotal}{deductible}</div>;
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
        htmlFor={SIMULATOR_FIELD_IDS.tipoCambio}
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
        {decimal('tipoCambio', tipoCambioDisplay)}
      </FormField>

      {subtotal}
      <FormField label="IVA Aduana/Otro" htmlFor={SIMULATOR_FIELD_IDS.ivaTrasladado} error={fieldErrors.ivaTrasladado} className="col-span-1 sm:col-span-3">
        {decimal('ivaTrasladado', ivaDisplay)}
      </FormField>
      {deductible}
    </div>
  );
}
