import { FormField, Input, Select } from '../../components/ui';
import { sanitizeDecimalInput } from '../../lib/decimal-input';
import { MEXICO_ISN_RATES, type PayrollExtendedAmarre } from '../../shared/engine/payroll-summary.engine';

export interface NominaSuaIsnFormGridProps {
  isLocked: boolean;
  lockReason: string | null;
  stateCode: string;
  selectedStateNotes?: string;
  isnRateInput: string;
  baseInput: string | null;
  totalPercepciones: number;
  resolvedBase: number;
  imssInput: string;
  rcvInput: string;
  infonavitInput: string;
  infonavitEstimate?: PayrollExtendedAmarre['infonavitEstimate'];
  onStateChange: (code: string) => void;
  onIsnRateChange: (val: string) => void;
  onBaseChange: (val: string | null) => void;
  onImssChange: (val: string) => void;
  onRcvChange: (val: string) => void;
  onInfonavitChange: (val: string) => void;
}

export function NominaSuaIsnFormGrid({
  isLocked,
  lockReason,
  stateCode,
  selectedStateNotes,
  isnRateInput,
  baseInput,
  totalPercepciones,
  resolvedBase,
  imssInput,
  rcvInput,
  infonavitInput,
  infonavitEstimate,
  onStateChange,
  onIsnRateChange,
  onBaseChange,
  onImssChange,
  onRcvChange,
  onInfonavitChange
}: NominaSuaIsnFormGridProps) {
  const estimatedInfonavit = infonavitEstimate?.usedXmlSbc ? infonavitEstimate.infonavit5Pct : resolvedBase * 0.05;
  const isnRateNum = Number.parseFloat(isnRateInput);
  const isnRateError =
    isnRateInput.trim() !== '' && (!Number.isFinite(isnRateNum) || isnRateNum < 0 || isnRateNum > 10)
      ? 'La tasa ISN debe estar entre 0% y 10%.'
      : undefined;
  const infonavitHint = lockReason
    ?? (infonavitEstimate?.usedXmlSbc
      ? `5% sobre SalarioBaseCotApor × NumDiasPagados (tope 25 UMAs, ${infonavitEstimate.receiptsWithSbc} recibos)`
      : 'Estimar INFONAVIT como 5% de la base gravable ISN (sin SBC en XML)');
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 text-xs">
      <FormField label="Estado ISN (32 Entidades)" htmlFor="isn-state-select" hint={selectedStateNotes}>
        <Select
          id="isn-state-select"
          disabled={isLocked}
          value={stateCode}
          onChange={(e) => onStateChange(e.target.value)}
        >
          {MEXICO_ISN_RATES.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name} ({s.ratePct.toFixed(2)}%)
            </option>
          ))}
        </Select>
      </FormField>

      <FormField label="Tasa ISN (%)" htmlFor="isn-rate-input" error={isnRateError}>
        <Input
          id="isn-rate-input"
          type="text"
          inputMode="decimal"
          disabled={isLocked}
          value={isnRateInput}
          onChange={(e) => onIsnRateChange(sanitizeDecimalInput(e.target.value))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField
        label="Base Gravable ISN ($)"
        htmlFor="isn-base-input"
        labelExtra={
          <button
            type="button"
            disabled={isLocked}
            onClick={() => onBaseChange(null)}
            title={lockReason ?? 'Aplicar total de percepciones de los recibos Tipo N del periodo'}
            className="text-[11px] font-semibold text-blue-700 hover:underline disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            Usar nómina
          </button>
        }
      >
        <Input
          id="isn-base-input"
          type="text"
          inputMode="decimal"
          disabled={isLocked}
          placeholder={String(totalPercepciones)}
          value={baseInput === null ? String(totalPercepciones) : baseInput}
          onChange={(e) => onBaseChange(sanitizeDecimalInput(e.target.value))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="IMSS Patronal ($)" htmlFor="sua-imss-input">
        <Input
          id="sua-imss-input"
          type="text"
          inputMode="decimal"
          disabled={isLocked}
          value={imssInput}
          onChange={(e) => onImssChange(sanitizeDecimalInput(e.target.value))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="RCV Patronal ($)" htmlFor="sua-rcv-input">
        <Input
          id="sua-rcv-input"
          type="text"
          inputMode="decimal"
          disabled={isLocked}
          value={rcvInput}
          onChange={(e) => onRcvChange(sanitizeDecimalInput(e.target.value))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField
        label="INFONAVIT 5% ($)"
        htmlFor="sua-infonavit-input"
        labelExtra={
          <button
            type="button"
            disabled={isLocked}
            onClick={() => onInfonavitChange(estimatedInfonavit.toFixed(2))}
            title={infonavitHint}
            className="text-[11px] font-semibold text-blue-700 hover:underline disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            Estimar 5%
          </button>
        }
      >
        <Input
          id="sua-infonavit-input"
          type="text"
          inputMode="decimal"
          disabled={isLocked}
          value={infonavitInput}
          onChange={(e) => onInfonavitChange(sanitizeDecimalInput(e.target.value))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>
    </div>
  );
}
