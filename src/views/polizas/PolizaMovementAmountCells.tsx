import React, { useState } from 'react';
import { Trash2, Zap } from 'lucide-react';
import { Button, IconButton, Input } from '../../components/ui';
import { formatDecimalOnBlur, parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { formatCurrency } from '../../lib/formatters';
import type { Account } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';
import { appendBlankDraftMovement } from './polizaDirtyCheck';

interface PolizaMovementAmountCellsProps {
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

  const updateAmount = (field: 'cargo' | 'abono', val: number) => {
    setMovements((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        return field === 'cargo'
          ? { ...item, cargo: val, abono: val > 0 ? 0 : item.abono }
          : { ...item, abono: val, cargo: val > 0 ? 0 : item.cargo };
      })
    );
  };

  const handleFieldChange = (field: 'cargo' | 'abono', raw: string) => {
    const sanitized = sanitizeDecimalInput(raw);
    if (field === 'cargo') setCargoDraft(sanitized);
    else setAbonoDraft(sanitized);
    updateAmount(field, parseDecimalDraft(sanitized));
  };

  const handleFieldPaste = (field: 'cargo' | 'abono', e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    const sanitized = sanitizeDecimalInput(pasted);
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

  return (
    <>
      <td className="p-2 w-36 text-right">
        <Input
          ref={(el) => {
            cargoRefs.current[idx] = el;
          }}
          size="sm"
          type="text"
          inputMode="decimal"
          aria-label={`Cargo partida ${idx + 1}`}
          value={cargoDisplay}
          placeholder="0.00"
          onFocus={(e) => {
            onRowFocus(idx);
            setCargoDraft(mov.cargo > 0 ? String(mov.cargo) : '');
            const target = e.currentTarget;
            target.select();
            requestAnimationFrame(() => target.select());
          }}
          onBlur={() => handleFieldBlur('cargo')}
          onPaste={(e) => handleFieldPaste('cargo', e)}
          onKeyDown={(e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) {
              e.preventDefault();
              return;
            }
            if (e.key === '=' || e.key === ' ') {
              e.preventDefault();
              if (difference !== 0) {
                applyBalanceToRow(idx, 'cargo');
                setCargoDraft(null);
              }
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (mov.cargo > 0) {
                if (isLastRow) {
                  if (isAlreadyBalanced) {
                    onLastRowSubmitFocus();
                  } else {
                    appendBlankRowAndFocus();
                  }
                } else {
                  accountRefs.current[idx + 1]?.focus();
                  accountRefs.current[idx + 1]?.select();
                }
              } else {
                abonoRefs.current[idx]?.focus();
                abonoRefs.current[idx]?.select();
              }
            }
          }}
          onChange={(e) => handleFieldChange('cargo', e.target.value)}
          className="font-mono tabular-nums text-right"
        />
        {difference < 0 && !mov.cargo && !mov.abono && (
          <Button
            variant="export-outline"
            size="sm"
            tabIndex={-1}
            onClick={() => applyBalanceToRow(idx, 'cargo')}
            title="Pulsa = o clic para cuadrar este cargo"
            leftIcon={<Zap className="w-3 h-3" aria-hidden="true" />}
            className="mt-1 w-full text-[11px]! font-mono tabular-nums px-1! py-0.5! rounded! gap-1!"
          >
            <span>Cuadrar</span>
            <span>{formatCurrency(Math.abs(difference))}</span>
          </Button>
        )}
      </td>

      <td className="p-2 w-36 text-right">
        <Input
          ref={(el) => {
            abonoRefs.current[idx] = el;
          }}
          size="sm"
          type="text"
          inputMode="decimal"
          aria-label={`Abono partida ${idx + 1}`}
          value={abonoDisplay}
          placeholder="0.00"
          onFocus={(e) => {
            onRowFocus(idx);
            setAbonoDraft(mov.abono > 0 ? String(mov.abono) : '');
            const target = e.currentTarget;
            target.select();
            requestAnimationFrame(() => target.select());
          }}
          onBlur={() => handleFieldBlur('abono')}
          onPaste={(e) => handleFieldPaste('abono', e)}
          onKeyDown={(e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) {
              e.preventDefault();
              return;
            }
            if (e.key === '=' || e.key === ' ') {
              e.preventDefault();
              if (difference !== 0) {
                applyBalanceToRow(idx, 'abono');
                setAbonoDraft(null);
              }
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (isLastRow) {
                if (isAlreadyBalanced) {
                  onLastRowSubmitFocus();
                } else {
                  appendBlankRowAndFocus();
                }
              } else {
                accountRefs.current[idx + 1]?.focus();
                accountRefs.current[idx + 1]?.select();
              }
            }
          }}
          onChange={(e) => handleFieldChange('abono', e.target.value)}
          className="font-mono tabular-nums text-right"
        />
        {difference > 0 && !mov.cargo && !mov.abono && (
          <Button
            variant="export-outline"
            size="sm"
            tabIndex={-1}
            onClick={() => applyBalanceToRow(idx, 'abono')}
            title="Pulsa = o clic para cuadrar este abono"
            leftIcon={<Zap className="w-3 h-3" aria-hidden="true" />}
            className="mt-1 w-full text-[11px]! font-mono tabular-nums px-1! py-0.5! rounded! gap-1!"
          >
            <span>Cuadrar</span>
            <span>{formatCurrency(difference)}</span>
          </Button>
        )}
      </td>

      <td className="p-2 text-center w-10">
        {movementsCount > 2 && (
          <IconButton
            size="sm"
            variant="ghost"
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
