import React, { useState } from 'react';
import { Trash2, Zap } from 'lucide-react';
import { Button, IconButton, Input } from '../../components/ui';
import { formatDecimalOnBlur, parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { Account } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';
import { appendBlankDraftMovement } from './polizaDirtyCheck';

interface PolizaMovementAmountCellsProps {
  isPeriodLocked?: boolean;
  idx: number;
  mov: DraftMovement;
  movementsCount: number;
  isLastRow: boolean;
  difference: number;
  isBalanced?: boolean;
  affectableAccounts?: Account[];
  concepto?: string;
  accountRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  cargoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  abonoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  setMovements: React.Dispatch<React.SetStateAction<DraftMovement[]>>;
  applyBalanceToRow: (idx: number, type: 'cargo' | 'abono') => void;
  onRowFocus: (idx: number) => void;
  onDeleteRow: (idx: number) => void;
  autoBalanceDifference: () => void;
  onLastRowSubmitFocus: () => void;
}

export function resolveMovementBlurAmount(draft: string | null): number | null {
  if (draft === null) return null;
  return parseDecimalDraft(formatDecimalOnBlur(draft));
}

export function formatMovementAmountDisplay(amount: number): string {
  if (!(amount > 0)) return '';
  if (!Number.isFinite(amount)) return Number(0).toFixed(2);
  return amount.toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function PolizaMovementAmountCells({
  isPeriodLocked = false,
  idx,
  mov,
  movementsCount,
  isLastRow,
  difference,
  isBalanced,
  affectableAccounts = [],
  concepto = '',
  accountRefs,
  cargoRefs,
  abonoRefs,
  setMovements,
  applyBalanceToRow,
  onRowFocus,
  onDeleteRow,
  onLastRowSubmitFocus
}: PolizaMovementAmountCellsProps) {
  const [cargoDraft, setCargoDraft] = useState<string | null>(null);
  const [abonoDraft, setAbonoDraft] = useState<string | null>(null);
  const [cargoMeDraft, setCargoMeDraft] = useState<string | null>(null);
  const [abonoMeDraft, setAbonoMeDraft] = useState<string | null>(null);
  const [tcDraft, setTcDraft] = useState<string | null>(null);

  const selectedAcc = affectableAccounts.find((a) => a.id === mov.accountId);
  const isUsdAccount = selectedAcc?.currency === 'USD';

  const isAlreadyBalanced =
    isBalanced !== undefined
      ? isBalanced
      : Math.abs(difference) < 0.01 && (mov.cargo > 0 || mov.abono > 0);

  const appendBlankRowAndFocus = () => {
    setMovements((prev) => appendBlankDraftMovement(prev, affectableAccounts, concepto));
    requestAnimationFrame(() => {
      accountRefs.current[idx + 1]?.focus();
      accountRefs.current[idx + 1]?.select();
    });
  };

  const advanceOnEnter = (hasPositiveAmount: boolean, isCargoSide: boolean) => {
    if (isCargoSide && !hasPositiveAmount) {
      abonoRefs.current[idx]?.focus();
      abonoRefs.current[idx]?.select();
      return;
    }
    if (isLastRow) {
      if (isAlreadyBalanced) onLastRowSubmitFocus();
      else appendBlankRowAndFocus();
    } else {
      accountRefs.current[idx + 1]?.focus();
      accountRefs.current[idx + 1]?.select();
    }
  };

  const selectOnFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    const target = e.currentTarget;
    const initial = target.value;
    target.select();
    requestAnimationFrame(() => {
      if (document.activeElement === target && target.value === initial) target.select();
    });
  };

  const updateAmount = (field: 'cargo' | 'abono', val: number) => {
    setMovements((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const tc = item.tipoCambio && item.tipoCambio > 0 ? item.tipoCambio : null;
        const derivedMe = tc && val > 0 ? fromCents(toCents(val / tc)) : val > 0 ? (field === 'cargo' ? item.cargoMe ?? null : item.abonoMe ?? null) : null;
        return field === 'cargo'
          ? { ...item, cargo: val, abono: val > 0 ? 0 : item.abono, ...(isUsdAccount ? { cargoMe: derivedMe, abonoMe: val > 0 ? null : item.abonoMe } : {}) }
          : { ...item, abono: val, cargo: val > 0 ? 0 : item.cargo, ...(isUsdAccount ? { abonoMe: derivedMe, cargoMe: val > 0 ? null : item.cargoMe } : {}) };
      })
    );
  };

  const updateMeAmount = (field: 'cargoMe' | 'abonoMe', val: number) => {
    const clean = val > 0 ? fromCents(toCents(val)) : null;
    setMovements((prev) => prev.map((item, i) => {
      if (i !== idx) return item;
      const tc = item.tipoCambio && item.tipoCambio > 0 ? item.tipoCambio : 0;
      const mxn = clean !== null && tc > 0 ? fromCents(toCents(clean * tc)) : undefined;
      if (field === 'cargoMe') {
        return { ...item, cargoMe: clean, abonoMe: clean !== null ? null : item.abonoMe, ...(mxn !== undefined ? { cargo: mxn, abono: 0 } : val === 0 ? { cargo: 0 } : {}) };
      }
      return { ...item, abonoMe: clean, cargoMe: clean !== null ? null : item.cargoMe, ...(mxn !== undefined ? { abono: mxn, cargo: 0 } : val === 0 ? { abono: 0 } : {}) };
    }));
  };

  const updateTipoCambio = (rawTc: number) => {
    const nextTc = rawTc > 0 ? Number(rawTc.toFixed(6)) : null;
    setMovements((prev) => prev.map((item, i) => {
      if (i !== idx) return item;
      if (!nextTc) return { ...item, tipoCambio: null };
      if ((item.cargoMe ?? 0) > 0) return { ...item, tipoCambio: nextTc, cargo: fromCents(toCents((item.cargoMe ?? 0) * nextTc)), abono: 0 };
      if ((item.abonoMe ?? 0) > 0) return { ...item, tipoCambio: nextTc, abono: fromCents(toCents((item.abonoMe ?? 0) * nextTc)), cargo: 0 };
      if (item.cargo > 0) return { ...item, tipoCambio: nextTc, cargoMe: fromCents(toCents(item.cargo / nextTc)) };
      if (item.abono > 0) return { ...item, tipoCambio: nextTc, abonoMe: fromCents(toCents(item.abono / nextTc)) };
      return { ...item, tipoCambio: nextTc };
    }));
  };

  const handleFieldChange = (field: 'cargo' | 'abono', raw: string) => {
    const sanitized = sanitizeDecimalInput(raw);
    if (field === 'cargo') setCargoDraft(sanitized);
    else setAbonoDraft(sanitized);
    updateAmount(field, parseDecimalDraft(sanitized));
  };

  const handleFieldPaste = (field: 'cargo' | 'abono', e: React.ClipboardEvent<HTMLInputElement>) => {
    const sanitized = sanitizeDecimalInput(e.clipboardData.getData('text'));
    e.preventDefault();
    if (field === 'cargo') setCargoDraft(sanitized);
    else setAbonoDraft(sanitized);
    updateAmount(field, parseDecimalDraft(sanitized));
  };

  const handleFieldBlur = (field: 'cargo' | 'abono') => {
    const draft = field === 'cargo' ? cargoDraft : abonoDraft;
    if (draft === null) return;
    const nextAmount = resolveMovementBlurAmount(draft);
    if (nextAmount === null) return;
    if (field === 'cargo') setCargoDraft(null);
    else setAbonoDraft(null);
    updateAmount(field, nextAmount);
  };

  const cargoDisplay = cargoDraft !== null ? cargoDraft : formatMovementAmountDisplay(mov.cargo);
  const abonoDisplay = abonoDraft !== null ? abonoDraft : formatMovementAmountDisplay(mov.abono);
  const cargoMeDisplay = cargoMeDraft !== null ? cargoMeDraft : formatMovementAmountDisplay(mov.cargoMe ?? 0);
  const abonoMeDisplay = abonoMeDraft !== null ? abonoMeDraft : formatMovementAmountDisplay(mov.abonoMe ?? 0);
  const tcDisplay = tcDraft !== null ? tcDraft : mov.tipoCambio && mov.tipoCambio > 0 ? String(mov.tipoCambio) : '';

  return (
    <>
      <td className="p-2 w-40 min-w-[144px] text-right align-top">
        <Input
          ref={(el) => { cargoRefs.current[idx] = el; }}
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isPeriodLocked}
          aria-label={`Cargo partida ${idx + 1}`}
          value={cargoDisplay}
          placeholder="0.00"
          onFocus={(e) => {
            onRowFocus(idx);
            setCargoDraft(mov.cargo > 0 ? String(mov.cargo) : '');
            selectOnFocus(e);
          }}
          onBlur={() => handleFieldBlur('cargo')}
          onPaste={(e) => handleFieldPaste('cargo', e)}
          onKeyDown={(e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
            if (e.key === '=' || e.key === ' ') {
              e.preventDefault();
              if (difference !== 0) { applyBalanceToRow(idx, 'cargo'); setCargoDraft(null); }
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              advanceOnEnter(mov.cargo > 0, true);
            }
          }}
          onChange={(e) => handleFieldChange('cargo', e.target.value)}
          className="font-mono tabular-nums text-right"
        />
        {isUsdAccount && (
          <div className="mt-1 flex flex-col gap-1">
            <Input
              size="sm"
              type="text"
              inputMode="decimal"
              disabled={isPeriodLocked}
              aria-label={`Cargo USD partida ${idx + 1}`}
              value={cargoMeDisplay}
              placeholder="USD 0.00"
              onFocus={(e) => {
                onRowFocus(idx);
                setCargoMeDraft(mov.cargoMe && mov.cargoMe > 0 ? String(mov.cargoMe) : '');
                selectOnFocus(e);
              }}
              onBlur={() => { if (cargoMeDraft === null) return; const n = resolveMovementBlurAmount(cargoMeDraft); setCargoMeDraft(null); if (n !== null) updateMeAmount('cargoMe', n); }}
              onKeyDown={(e) => {
                if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
                if (e.key === 'Enter') { e.preventDefault(); advanceOnEnter((mov.cargoMe ?? 0) > 0 || mov.cargo > 0, true); }
              }}
              onChange={(e) => { const s = sanitizeDecimalInput(e.target.value); setCargoMeDraft(s); updateMeAmount('cargoMe', parseDecimalDraft(s)); }}
              className="font-mono tabular-nums text-right text-[11px]! py-0.5! bg-emerald-50/50!" />
            <Input size="sm" type="text" inputMode="decimal" disabled={isPeriodLocked} aria-label={`Tipo de cambio partida ${idx + 1}`}
              value={tcDisplay} placeholder="T.C."
              onFocus={(e) => {
                onRowFocus(idx);
                setTcDraft(mov.tipoCambio && mov.tipoCambio > 0 ? String(mov.tipoCambio) : '');
                selectOnFocus(e);
              }}
              onBlur={() => { if (tcDraft === null) return; const n = parseDecimalDraft(tcDraft, 6); setTcDraft(null); updateTipoCambio(n); }}
              onKeyDown={(e) => {
                if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
                if (e.key === 'Enter') { e.preventDefault(); advanceOnEnter(mov.cargo > 0 || mov.abono > 0, mov.cargo > 0); }
              }}
              onChange={(e) => { const s = sanitizeDecimalInput(e.target.value, 6); setTcDraft(s); updateTipoCambio(parseDecimalDraft(s, 6)); }}
              className="font-mono tabular-nums text-right text-[11px]! py-0.5! bg-slate-50!" />
          </div>
        )}
        {difference < 0 && !mov.cargo && !mov.abono && !isPeriodLocked && (
          <Button variant="export-outline" size="sm" tabIndex={-1} onClick={() => applyBalanceToRow(idx, 'cargo')}
            title="Pulsa = o clic para cuadrar este cargo" leftIcon={<Zap className="w-3 h-3" aria-hidden="true" />}
            className="mt-1 w-full text-[11px]! font-mono tabular-nums px-1! py-0.5! rounded! gap-1!">
            <span>Cuadrar</span><span>{formatCurrency(Math.abs(difference))}</span>
          </Button>
        )}
      </td>

      <td className="p-2 w-40 min-w-[144px] text-right align-top">
        <Input
          ref={(el) => { abonoRefs.current[idx] = el; }}
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isPeriodLocked}
          aria-label={`Abono partida ${idx + 1}`}
          value={abonoDisplay}
          placeholder="0.00"
          onFocus={(e) => {
            onRowFocus(idx);
            setAbonoDraft(mov.abono > 0 ? String(mov.abono) : '');
            selectOnFocus(e);
          }}
          onBlur={() => handleFieldBlur('abono')}
          onPaste={(e) => handleFieldPaste('abono', e)}
          onKeyDown={(e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
            if (e.key === '=' || e.key === ' ') {
              e.preventDefault();
              if (difference !== 0) { applyBalanceToRow(idx, 'abono'); setAbonoDraft(null); }
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              advanceOnEnter(true, false);
            }
          }}
          onChange={(e) => handleFieldChange('abono', e.target.value)}
          className="font-mono tabular-nums text-right"
        />
        {isUsdAccount && (
          <div className="mt-1 flex flex-col gap-1">
            <Input size="sm" type="text" inputMode="decimal" disabled={isPeriodLocked} aria-label={`Abono USD partida ${idx + 1}`}
              value={abonoMeDisplay} placeholder="USD 0.00"
              onFocus={(e) => {
                onRowFocus(idx);
                setAbonoMeDraft(mov.abonoMe && mov.abonoMe > 0 ? String(mov.abonoMe) : '');
                selectOnFocus(e);
              }}
              onBlur={() => { if (abonoMeDraft === null) return; const n = resolveMovementBlurAmount(abonoMeDraft); setAbonoMeDraft(null); if (n !== null) updateMeAmount('abonoMe', n); }}
              onKeyDown={(e) => {
                if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
                if (e.key === 'Enter') { e.preventDefault(); advanceOnEnter(true, false); }
              }}
              onChange={(e) => { const s = sanitizeDecimalInput(e.target.value); setAbonoMeDraft(s); updateMeAmount('abonoMe', parseDecimalDraft(s)); }}
              className="font-mono tabular-nums text-right text-[11px]! py-0.5! bg-emerald-50/50!" />
          </div>
        )}
        {difference > 0 && !mov.cargo && !mov.abono && !isPeriodLocked && (
          <Button variant="export-outline" size="sm" tabIndex={-1} onClick={() => applyBalanceToRow(idx, 'abono')}
            title="Pulsa = o clic para cuadrar este abono" leftIcon={<Zap className="w-3 h-3" aria-hidden="true" />}
            className="mt-1 w-full text-[11px]! font-mono tabular-nums px-1! py-0.5! rounded! gap-1!">
            <span>Cuadrar</span><span>{formatCurrency(difference)}</span>
          </Button>
        )}
      </td>

      <td className="p-2 text-center w-10">
        {movementsCount > 2 && (
          <IconButton
            size="sm"
            variant="ghost"
            disabled={isPeriodLocked}
            ariaLabel={`Eliminar partida ${idx + 1}`}
            onClick={() => onDeleteRow(idx)}
            className="text-slate-600 hover:text-red-700 hover:bg-red-50"
            icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
          />
        )}
      </td>
    </>
  );
}
