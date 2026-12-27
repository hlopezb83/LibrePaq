import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { Input } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { PolizaMovementAmountCells } from './PolizaMovementAmountCells';
import { PolizaMovementBankFields } from './PolizaMovementBankFields';
import { shouldTriggerDittoKey } from './polizaDirtyCheck';
import type { useRenglonMovimiento } from './PolizaMovementRow';
import { ReferenciaMovimiento } from './ReferenciaMovimiento';
import { cambiarCuentaDePartida } from './bancosDePoliza';

export function RenglonMovimiento(estado: ReturnType<typeof useRenglonMovimiento>) {
  const {
    isPeriodLocked, idx, mov, movementsCount, affectableAccounts, concepto, difference,
    accountRefs, referenciaRefs, conceptoRefs, cargoRefs, abonoRefs, setMovements,
    applyBalanceToRow, addIva16Line, onRowFocus, onDeleteRow, autoBalanceDifference,
    onLastRowSubmitFocus, showBankFields, setShowBankFields, isLastRow, currentAcc, isBank102
  } = estado;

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
          placeholder="Elige la cuenta contable"
          disabled={isPeriodLocked}
          onInputRef={(el) => {
            accountRefs.current[idx] = el;
          }}
          onChange={(val) => {
            setMovements((prev) =>
              prev.map((item, i) => (i === idx ? cambiarCuentaDePartida(item, val, affectableAccounts) : item))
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

      <ReferenciaMovimiento estado={estado} />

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
}
