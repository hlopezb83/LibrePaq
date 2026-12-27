import React, { useState } from 'react';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { Account } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';
import { appendBlankDraftMovement } from './polizaDirtyCheck';
import { resolveMovementBlurAmount, formatMovementAmountDisplay } from './importesMovimiento';
export { resolveMovementBlurAmount, formatMovementAmountDisplay };
import { CeldasImportes } from './CeldasImportes';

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

export function useImportesMovimiento({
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
  const hintId = React.useId();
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

  return {
    hintId, selectedAcc, isPeriodLocked, idx, mov, movementsCount, difference, cargoRefs, abonoRefs,
    applyBalanceToRow, onRowFocus, onDeleteRow, setCargoDraft, setAbonoDraft, cargoMeDraft,
    setCargoMeDraft, abonoMeDraft, setAbonoMeDraft, tcDraft, setTcDraft, isUsdAccount,
    advanceOnEnter, selectOnFocus, updateMeAmount, updateTipoCambio, handleFieldChange,
    handleFieldPaste, handleFieldBlur, cargoDisplay, abonoDisplay, cargoMeDisplay,
    abonoMeDisplay, tcDisplay
  };
}

export function PolizaMovementAmountCells(props: PolizaMovementAmountCellsProps) {
  const estado = useImportesMovimiento(props);
  return <CeldasImportes {...estado} />;
}
