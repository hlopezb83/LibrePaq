import { useRef } from 'react';
import { X } from 'lucide-react';
import { IconButton, Input, SegmentedControl, Select } from '../../components/ui';
import { MESES_SAT } from '../../shared/sat-constants';
import type { PolizaPeriodScope } from './filterPolizas';

interface PolizasAdvancedFilterRowProps {
  currentPeriod?: number;
  periodScope: PolizaPeriodScope;
  setPeriodScope?: (s: PolizaPeriodScope) => void;
  periodFrom: number;
  setPeriodFrom?: (p: number) => void;
  periodTo: number;
  setPeriodTo?: (p: number) => void;
  minAmount: string;
  setMinAmount?: (v: string) => void;
  maxAmount: string;
  setMaxAmount?: (v: string) => void;
}

export function PolizasAdvancedFilterRow({
  currentPeriod,
  periodScope,
  setPeriodScope,
  periodFrom,
  setPeriodFrom,
  periodTo,
  setPeriodTo,
  minAmount,
  setMinAmount,
  maxAmount,
  setMaxAmount
}: PolizasAdvancedFilterRowProps) {
  if (!setPeriodScope && !setMinAmount && !setMaxAmount) return null;

  const minAmountInputRef = useRef<HTMLInputElement>(null);
  const hasAmountFilter = minAmount.trim() !== '' || maxAmount.trim() !== '';
  const minNum = minAmount.trim() !== '' ? Number(minAmount) : null;
  const maxNum = maxAmount.trim() !== '' ? Number(maxAmount) : null;
  const isAmountRangeInvalid =
    minNum !== null &&
    maxNum !== null &&
    Number.isFinite(minNum) &&
    Number.isFinite(maxNum) &&
    minNum > maxNum;

  return (
    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs">
      {setPeriodScope && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-slate-600 shrink-0">Periodo:</span>
          <SegmentedControl
            ariaLabel="Rango de periodos"
            size="sm"
            value={periodScope}
            onChange={setPeriodScope}
            options={[
              { id: 'CURRENT', label: `Mes Actual (P${String(currentPeriod ?? 1).padStart(2, '0')})` },
              { id: 'YTD', label: `Ene–P${String(currentPeriod ?? 12).padStart(2, '0')}` },
              { id: 'RANGE', label: 'Rango' }
            ]}
          />
          {periodScope === 'RANGE' && setPeriodFrom && setPeriodTo && (
            <div className="inline-flex flex-wrap items-center gap-1.5 ml-1">
              <label htmlFor="polizas-period-from" className="visually-hidden">
                Periodo inicial
              </label>
              <Select
                id="polizas-period-from"
                size="sm"
                aria-label="Periodo inicial"
                value={periodFrom}
                onChange={(e) => {
                  const nextFrom = Number(e.target.value);
                  setPeriodFrom(nextFrom);
                  if (nextFrom > periodTo) setPeriodTo(nextFrom);
                }}
                className="font-mono text-[11px]"
              >
                {MESES_SAT.map((m) => (
                  <option key={m.periodo} value={m.periodo}>
                    P{String(m.periodo).padStart(2, '0')} {m.nombre.slice(0, 3)}
                  </option>
                ))}
              </Select>
              <span className="text-slate-600">a</span>
              <label htmlFor="polizas-period-to" className="visually-hidden">
                Periodo final
              </label>
              <Select
                id="polizas-period-to"
                size="sm"
                aria-label="Periodo final"
                value={periodTo}
                onChange={(e) => {
                  const nextTo = Number(e.target.value);
                  setPeriodTo(nextTo);
                  if (nextTo < periodFrom) setPeriodFrom(nextTo);
                }}
                className="font-mono text-[11px]"
              >
                {MESES_SAT.map((m) => (
                  <option key={m.periodo} value={m.periodo}>
                    P{String(m.periodo).padStart(2, '0')} {m.nombre.slice(0, 3)}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
      )}

      {(setMinAmount || setMaxAmount) && (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filtro por rango de montos"
        >
          <span className="text-[11px] font-bold text-slate-600">Monto ($):</span>
          {setMinAmount && (
            <>
              <label htmlFor="polizas-min-amount" className="visually-hidden">
                Monto mínimo en pesos
              </label>
              <Input
                ref={minAmountInputRef}
                id="polizas-min-amount"
                size="sm"
                aria-label="Monto mínimo"
                aria-invalid={isAmountRangeInvalid}
                aria-describedby={isAmountRangeInvalid ? 'polizas-amount-range-error' : undefined}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={minAmount}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => setMinAmount(e.target.value)}
                placeholder="Mínimo"
                className={`w-24! h-[30px]! font-mono tabular-nums text-xs rounded-lg ${
                  isAmountRangeInvalid ? 'border-red-500! ring-1 ring-red-500/30' : ''
                }`}
              />
            </>
          )}
          <span className="text-slate-600">–</span>
          {setMaxAmount && (
            <>
              <label htmlFor="polizas-max-amount" className="visually-hidden">
                Monto máximo en pesos
              </label>
              <Input
                id="polizas-max-amount"
                size="sm"
                aria-label="Monto máximo"
                aria-invalid={isAmountRangeInvalid}
                aria-describedby={isAmountRangeInvalid ? 'polizas-amount-range-error' : undefined}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={maxAmount}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => setMaxAmount(e.target.value)}
                placeholder="Máximo"
                className={`w-24! h-[30px]! font-mono tabular-nums text-xs rounded-lg ${
                  isAmountRangeInvalid ? 'border-red-500! ring-1 ring-red-500/30' : ''
                }`}
              />
            </>
          )}
          {hasAmountFilter && (
            <IconButton
              size="sm"
              variant="ghost"
              ariaLabel="Limpiar rango de montos"
              title="Limpiar montos mínimo y máximo"
              onClick={() => {
                setMinAmount?.('');
                setMaxAmount?.('');
                requestAnimationFrame(() => minAmountInputRef.current?.focus());
              }}
              className="min-h-[28px]! min-w-[28px]! w-7! h-7! text-slate-600 hover:text-slate-900"
              icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
            />
          )}
          {isAmountRangeInvalid && (
            <span id="polizas-amount-range-error" role="alert" className="text-[11px] font-semibold text-red-700">
              El monto mínimo no puede ser mayor al máximo.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
