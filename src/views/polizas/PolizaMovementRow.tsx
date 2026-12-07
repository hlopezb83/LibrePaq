import React, { useState } from 'react';
import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { Input, Select } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { Account, BusinessSegment, CfdiDocument } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';
import { PolizaMovementAmountCells } from './PolizaMovementAmountCells';
import { PolizaMovementBankFields } from './PolizaMovementBankFields';
import { shouldTriggerDittoKey } from './polizaDirtyCheck';

export interface PolizaMovementRowProps {
  isPeriodLocked?: boolean;
  idx: number;
  mov: DraftMovement;
  movementsCount: number;
  accounts?: Account[];
  accountsById?: Map<string, Account>;
  affectableAccounts: Account[];
  businessSegments?: BusinessSegment[];
  cfdiUuids?: string[];
  cfdisByUuid?: Map<string, CfdiDocument>;
  concepto: string;
  difference: number;
  accountRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  referenciaRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  conceptoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  cargoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  abonoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  setMovements: React.Dispatch<React.SetStateAction<DraftMovement[]>>;
  applyBalanceToRow: (idx: number, type: 'cargo' | 'abono') => void;
  addIva16Line: (idx: number) => void;
  onRowFocus: (idx: number) => void;
  onDeleteRow: (idx: number) => void;
  autoBalanceDifference: () => void;
  onLastRowSubmitFocus: () => void;
}

export const PolizaMovementRow = React.memo(function PolizaMovementRow({
  isPeriodLocked = false,
  idx,
  mov,
  movementsCount,
  accounts,
  accountsById,
  affectableAccounts,
  businessSegments = [],
  cfdiUuids = [],
  cfdisByUuid,
  concepto,
  difference,
  accountRefs,
  referenciaRefs,
  conceptoRefs,
  cargoRefs,
  abonoRefs,
  setMovements,
  applyBalanceToRow,
  addIva16Line,
  onRowFocus,
  onDeleteRow,
  autoBalanceDifference,
  onLastRowSubmitFocus
}: PolizaMovementRowProps) {
  const [showBankFields, setShowBankFields] = useState(false);
  const isLastRow = idx === movementsCount - 1;
  const currentAcc = accountsById
    ? accountsById.get(mov.accountId)
    : accounts?.find((a) => a.id === mov.accountId);
  const isBank102 = Boolean(
    currentAcc && (currentAcc.code.startsWith('102') || currentAcc.satGroupCode?.startsWith('102'))
  );

  return (
    <tr
      onFocusCapture={() => onRowFocus(idx)}
      onKeyDown={(e) => {
        if (e.key === 'F4' && !isPeriodLocked) {
          e.preventDefault();
          e.stopPropagation();
          addIva16Line(idx);
        }
      }}
      className="erp-virtual-row hover:bg-slate-50/70 transition-colors"
    >
      <td className="p-2 min-w-[220px] xl:min-w-[250px]">
        <AccountPickerCombobox
          accounts={affectableAccounts}
          value={mov.accountId}
          disabled={isPeriodLocked}
          onInputRef={(el) => {
            accountRefs.current[idx] = el;
          }}
          onChange={(val) => {
            setMovements((prev) =>
              prev.map((item, i) => (i === idx ? { ...item, accountId: val } : item))
            );
          }}
          onAdvance={() => {
            referenciaRefs.current[idx]?.focus();
            referenciaRefs.current[idx]?.select();
          }}
          ariaLabel={`Cuenta contable partida ${idx + 1}`}
        />
        {currentAcc && (
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-600 font-mono">
            <span className="whitespace-nowrap">
              Saldo:{' '}
              <strong className="text-slate-800 tabular-nums">
                {formatCurrency(
                  'finalBalance' in currentAcc && typeof currentAcc.finalBalance === 'number'
                    ? currentAcc.finalBalance
                    : currentAcc.initialBalance
                )}
              </strong>
            </span>
            <span aria-hidden="true">•</span>
            <span
              className={`font-semibold whitespace-nowrap ${
                currentAcc.nature === 'DEUDORA' ? 'text-emerald-700' : 'text-blue-700'
              }`}
            >
              Naturaleza {currentAcc.nature}
            </span>
            {currentAcc.satGroupCode && (
              <>
                <span aria-hidden="true">•</span>
                <span className="text-slate-600 whitespace-nowrap">SAT {currentAcc.satGroupCode}</span>
              </>
            )}
          </div>
        )}
        {isBank102 && (
          <PolizaMovementBankFields
            idx={idx}
            mov={mov}
            isExpanded={showBankFields}
            onToggle={() => setShowBankFields((prev) => !prev)}
            setMovements={setMovements}
          />
        )}
      </td>

      <td className="p-2 w-24">
        <Input
          ref={(el) => {
            referenciaRefs.current[idx] = el;
          }}
          size="sm"
          type="text"
          disabled={isPeriodLocked}
          aria-label={`Referencia partida ${idx + 1}`}
          value={mov.referencia}
          placeholder="REF"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              conceptoRefs.current[idx]?.focus();
              conceptoRefs.current[idx]?.select();
            } else if (
              shouldTriggerDittoKey(
                e.key,
                e.currentTarget.value,
                e.currentTarget.selectionStart,
                e.currentTarget.selectionEnd
              )
            ) {
              e.preventDefault();
              setMovements((prev) =>
                prev.map((item, i) =>
                  i === idx
                    ? { ...item, referencia: idx > 0 ? prev[idx - 1]?.referencia || 'REF-01' : 'REF-01' }
                    : item
                )
              );
            }
          }}
          onChange={(e) => {
            const val = e.target.value;
            setMovements((prev) =>
              prev.map((item, i) => (i === idx ? { ...item, referencia: val } : item))
            );
          }}
          className="font-mono"
        />
      </td>

      <td className="p-2 min-w-[170px] xl:min-w-[200px] space-y-1">
        <Input
          ref={(el) => {
            conceptoRefs.current[idx] = el;
          }}
          size="sm"
          type="text"
          disabled={isPeriodLocked}
          aria-label={`Concepto partida ${idx + 1}`}
          value={mov.concepto}
          placeholder={concepto || 'Concepto...'}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (currentAcc?.nature === 'ACREEDORA') {
                abonoRefs.current[idx]?.focus();
                abonoRefs.current[idx]?.select();
              } else {
                cargoRefs.current[idx]?.focus();
                cargoRefs.current[idx]?.select();
              }
            } else if (
              shouldTriggerDittoKey(
                e.key,
                e.currentTarget.value,
                e.currentTarget.selectionStart,
                e.currentTarget.selectionEnd
              )
            ) {
              e.preventDefault();
              setMovements((prev) =>
                prev.map((item, i) =>
                  i === idx
                    ? { ...item, concepto: idx > 0 ? prev[idx - 1]?.concepto || concepto : concepto }
                    : item
                )
              );
            }
          }}
          onChange={(e) => {
            const val = e.target.value;
            setMovements((prev) =>
              prev.map((item, i) => (i === idx ? { ...item, concepto: val } : item))
            );
          }}
        />
        {cfdiUuids.length > 0 && (
          <Select
            size="sm"
            disabled={isPeriodLocked}
            aria-label={`UUID CFDI partida ${idx + 1}`}
            value={mov.cfdiUuid ?? ''}
            onChange={(e) => {
              const val = e.target.value || null;
              setMovements((prev) =>
                prev.map((item, i) => (i === idx ? { ...item, cfdiUuid: val } : item))
              );
            }}
            className="py-1! bg-slate-50! border-slate-200! text-[11px]! font-mono text-slate-600"
          >
            <option value="">UUID: Predeterminado cabecera</option>
            {cfdiUuids.map((u) => {
              const match = cfdisByUuid?.get(u.toUpperCase());
              const counterparty = match
                ? match.direction === 'EMITIDO'
                  ? match.receptorNombre
                  : match.emisorNombre
                : '';
              const label = match
                ? `${match.serie}-${match.folio} · ${formatCurrency(match.total)} · ${counterparty}`
                : `CFDI: ${u.slice(0, 14)}...`;
              return (
                <option key={u} value={u}>
                  {label}
                </option>
              );
            })}
          </Select>
        )}
        {businessSegments.length > 0 && (
          <Select
            size="sm"
            disabled={isPeriodLocked}
            aria-label={`Segmento de negocio partida ${idx + 1}`}
            value={mov.businessSegmentId ?? ''}
            onChange={(e) => {
              const val = e.target.value || null;
              setMovements((prev) =>
                prev.map((item, i) => (i === idx ? { ...item, businessSegmentId: val } : item))
              );
            }}
            className="py-1! bg-slate-50! border-slate-200! text-[11px]! text-slate-700"
          >
            <option value="">Segmento: Sin asignar</option>
            {businessSegments.filter((s) => s.isActive || s.id === mov.businessSegmentId).map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} — {s.name}
              </option>
            ))}
          </Select>
        )}
      </td>

      <PolizaMovementAmountCells
        isPeriodLocked={isPeriodLocked}
        idx={idx}
        mov={mov}
        movementsCount={movementsCount}
        isLastRow={isLastRow}
        difference={difference}
        affectableAccounts={affectableAccounts}
        concepto={concepto}
        accountRefs={accountRefs}
        cargoRefs={cargoRefs}
        abonoRefs={abonoRefs}
        setMovements={setMovements}
        applyBalanceToRow={applyBalanceToRow}
        onRowFocus={onRowFocus}
        onDeleteRow={onDeleteRow}
        autoBalanceDifference={autoBalanceDifference}
        onLastRowSubmitFocus={onLastRowSubmitFocus}
      />
    </tr>
  );
});
