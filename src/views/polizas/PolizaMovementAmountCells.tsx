import React from 'react';
import { Trash2, Zap } from 'lucide-react';
import { Button, IconButton, Input } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DraftMovement } from './poliza-editor.types';

interface PolizaMovementAmountCellsProps {
  idx: number;
  mov: DraftMovement;
  movementsCount: number;
  isLastRow: boolean;
  difference: number;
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

export function PolizaMovementAmountCells({
  idx,
  mov,
  movementsCount,
  isLastRow,
  difference,
  accountRefs,
  cargoRefs,
  abonoRefs,
  setMovements,
  applyBalanceToRow,
  onRowFocus,
  onDeleteRow
}: PolizaMovementAmountCellsProps) {
  const appendBlankRowAndFocus = () => {
    setMovements((prev) => [
      ...prev,
      {
        _rowId: crypto.randomUUID(),
        accountId: '',
        referencia: mov.referencia || 'REF-01',
        concepto: '',
        cargo: 0,
        abono: 0
      }
    ]);
    requestAnimationFrame(() => {
      accountRefs.current[idx + 1]?.focus();
      accountRefs.current[idx + 1]?.select();
    });
  };

  return (
    <>
      <td className="p-2 w-36 text-right">
        <Input
          ref={(el) => {
            cargoRefs.current[idx] = el;
          }}
          size="sm"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          aria-label={`Cargo partida ${idx + 1}`}
          value={mov.cargo || ''}
          placeholder="0.00"
          onWheel={(e) => e.currentTarget.blur()}
          onFocus={() => onRowFocus(idx)}
          onKeyDown={(e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) {
              e.preventDefault();
              return;
            }
            if (e.key === '=' || e.key === ' ') {
              e.preventDefault();
              if (difference !== 0) {
                applyBalanceToRow(idx, 'cargo');
              }
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (mov.cargo > 0) {
                if (isLastRow) {
                  appendBlankRowAndFocus();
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
          onChange={(e) => {
            const val = Number(e.target.value || 0);
            setMovements((prev) =>
              prev.map((item, i) =>
                i === idx ? { ...item, cargo: val, abono: val > 0 ? 0 : item.abono } : item
              )
            );
          }}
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
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          aria-label={`Abono partida ${idx + 1}`}
          value={mov.abono || ''}
          placeholder="0.00"
          onWheel={(e) => e.currentTarget.blur()}
          onFocus={() => onRowFocus(idx)}
          onKeyDown={(e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) {
              e.preventDefault();
              return;
            }
            if (e.key === '=' || e.key === ' ') {
              e.preventDefault();
              if (difference !== 0) {
                applyBalanceToRow(idx, 'abono');
              }
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (isLastRow) {
                appendBlankRowAndFocus();
              } else {
                accountRefs.current[idx + 1]?.focus();
                accountRefs.current[idx + 1]?.select();
              }
            }
          }}
          onChange={(e) => {
            const val = Number(e.target.value || 0);
            setMovements((prev) =>
              prev.map((item, i) =>
                i === idx ? { ...item, abono: val, cargo: val > 0 ? 0 : item.cargo } : item
              )
            );
          }}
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
