import { useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { IconButton, Input, Select, StatusBadge } from '../../components/ui';
import { formatDecimalOnBlur, parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { formatCurrency } from '../../lib/formatters';
import type { Account, BusinessSegment, PolizaTemplateMovement } from '../../shared/types';
import type { TemplateValidationResult } from './polizaTemplateHelpers';

export function PolizaTemplateBalanceSummary({
  amountMode,
  validation
}: {
  amountMode: 'FIXED' | 'PCT';
  validation: TemplateValidationResult;
}) {
  const isPct = amountMode === 'PCT';
  const cargos = isPct ? validation.sumCargoPct : validation.sumCargoFixed;
  const abonos = isPct ? validation.sumAbonoPct : validation.sumAbonoFixed;
  const diff = Math.abs(cargos - abonos);
  const balanced = diff < 0.01 && cargos > 0;
  const fmt = (v: number) => (isPct ? `${v.toFixed(2)}%` : formatCurrency(v));
  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
      <StatusBadge
        tone={balanced ? 'emerald' : 'amber'}
        icon={balanced ? <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> : <AlertCircle className="w-3 h-3" aria-hidden="true" />}
      >
        {balanced ? 'Cuadrada' : cargos === 0 && abonos === 0 ? 'Sin importes' : `Descuadre ${fmt(diff)}`}
      </StatusBadge>
      <span className="text-slate-600">
        Debe: <strong className="text-slate-900">{fmt(cargos)}</strong> · Haber: <strong className="text-slate-900">{fmt(abonos)}</strong>
      </span>
    </div>
  );
}

interface PolizaTemplateRowProps {
  idx: number;
  row: PolizaTemplateMovement;
  rowsCount: number;
  amountMode: 'FIXED' | 'PCT';
  validAffectable: Account[];
  activeSegments: BusinessSegment[];
  onChangeRow: (idx: number, updater: (row: PolizaTemplateMovement) => PolizaTemplateMovement) => void;
  onRemoveRow: (idx: number) => void;
}

export function PolizaTemplateRow({
  idx,
  row,
  rowsCount,
  amountMode,
  validAffectable,
  activeSegments,
  onChangeRow,
  onRemoveRow
}: PolizaTemplateRowProps) {
  const [cargoDraft, setCargoDraft] = useState<string | null>(null);
  const [abonoDraft, setAbonoDraft] = useState<string | null>(null);

  const selectedAccountId = validAffectable.find((a) => a.code === row.accountCode)?.id ?? '';
  const cargoVal = amountMode === 'PCT' ? (row.cargoPct ?? 0) : (row.cargoFixed ?? 0);
  const abonoVal = amountMode === 'PCT' ? (row.abonoPct ?? 0) : (row.abonoFixed ?? 0);

  const applyAmount = (field: 'cargo' | 'abono', val: number) => {
    onChangeRow(idx, (it) => {
      if (amountMode === 'PCT') {
        return field === 'cargo'
          ? { ...it, cargoPct: val, abonoPct: 0, cargoFixed: 0, abonoFixed: 0 }
          : { ...it, abonoPct: val, cargoPct: 0, cargoFixed: 0, abonoFixed: 0 };
      }
      return field === 'cargo'
        ? { ...it, cargoFixed: val, abonoFixed: 0, cargoPct: 0, abonoPct: 0 }
        : { ...it, abonoFixed: val, cargoFixed: 0, cargoPct: 0, abonoPct: 0 };
    });
  };

  const amountInput = (field: 'cargo' | 'abono') => {
    const isDebit = field === 'cargo';
    const label = isDebit ? 'Cargo' : 'Abono';
    const value = isDebit ? cargoVal : abonoVal;
    const draft = isDebit ? cargoDraft : abonoDraft;
    const setDraft = isDebit ? setCargoDraft : setAbonoDraft;
    const title = amountMode === 'PCT' ? `${label} %` : label;
    return (
      <Input
        type="text"
        size="sm"
        inputMode="decimal"
        aria-label={`${title} plantilla partida ${idx + 1}`}
        placeholder={amountMode === 'PCT' ? title : '0.00'}
        value={draft ?? (value > 0 ? value.toFixed(2) : '')}
        onFocus={() => setDraft(value > 0 ? String(value) : '')}
        onBlur={() => {
          const formatted = draft !== null ? formatDecimalOnBlur(draft) : '';
          setDraft(null);
          applyAmount(field, parseDecimalDraft(formatted));
        }}
        onChange={(e) => {
          const sanitized = sanitizeDecimalInput(e.target.value);
          setDraft(sanitized);
          applyAmount(field, parseDecimalDraft(sanitized));
        }}
        className="sm:col-span-2 text-right font-mono tabular-nums text-[11px]"
      />
    );
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
      <div className="sm:col-span-4">
        <AccountPickerCombobox
          accounts={validAffectable}
          value={selectedAccountId}
          ariaLabel={`Cuenta plantilla partida ${idx + 1}`}
          placeholder={row.accountCode ? `${row.accountCode} (seleccionar)` : 'Buscar cuenta afectable...'}
          onChange={(accountId) => {
            const acc = validAffectable.find((a) => a.id === accountId);
            onChangeRow(idx, (it) => ({ ...it, accountCode: acc?.code ?? '' }));
          }}
        />
      </div>
      <Input
        type="text"
        size="sm"
        aria-label={`Concepto plantilla partida ${idx + 1}`}
        placeholder="Concepto partida..."
        value={row.concepto ?? ''}
        onChange={(e) => onChangeRow(idx, (it) => ({ ...it, concepto: e.target.value }))}
        className="sm:col-span-3 text-[11px]"
      />
      {amountInput('cargo')}
      {amountInput('abono')}
      <div className="sm:col-span-1 flex justify-end sm:justify-center">
        <IconButton
          size="sm"
          variant="ghost"
          ariaLabel={`Quitar partida ${idx + 1}`}
          disabled={rowsCount <= 2}
          title={rowsCount <= 2 ? 'Se requieren al menos 2 partidas' : `Quitar partida ${idx + 1}`}
          onClick={() => onRemoveRow(idx)}
          className="text-red-600 hover:bg-red-50"
          icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
        />
      </div>
      {activeSegments.length > 0 && (
        <Select
          size="sm"
          containerClassName="sm:col-span-12"
          aria-label={`Segmento partida ${idx + 1}`}
          value={row.businessSegmentId ?? ''}
          onChange={(e) => {
            const val = e.target.value || null;
            onChangeRow(idx, (it) => ({ ...it, businessSegmentId: val }));
          }}
          className="text-[11px]"
        >
          <option value="">-- Sin segmento --</option>
          {activeSegments.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} — {s.name}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
