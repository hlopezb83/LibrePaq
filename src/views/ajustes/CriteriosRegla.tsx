import { X } from 'lucide-react';
import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { FormField, Input, Select } from '../../components/ui';
import type { AccountingRuleDirection } from '../../shared/types/accounting-rules.types';
import type { useReglasContables } from './AccountingRulesCard';
import { c0 } from '../../components/ui/cls';

type Estado = ReturnType<typeof useReglasContables>;

type Props = {
  estado: Estado;
};

export function CriteriosRegla({
  estado
}: Props) {
  const {
    isReadOnly, direction, matchRfc, setMatchRfc, matchClaveProdServ, setMatchClaveProdServ,
    matchUsoCfdi, setMatchUsoCfdi, operationAccountCode, setOperationAccountCode,
    counterAccountCode, setCounterAccountCode, deductiblePct, setDeductiblePct, priority,
    setPriority, affectableAccounts, validCounterAccounts, handleDirectionChange, rfcError,
    claveError, deductibleError, priorityError, operationAccountId, counterAccountId
  } = estado;
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <FormField htmlFor="rule-direction" label="Dirección">
          <Select id="rule-direction" disabled={isReadOnly} value={direction} onChange={(e) => handleDirectionChange(e.target.value as AccountingRuleDirection)} className="font-medium">
            <option value="RECIBIDO">RECIBIDO (Gasto)</option>
            <option value="EMITIDO">EMITIDO (Ingreso)</option>
          </Select>
        </FormField>
        <FormField htmlFor="rule-rfc" label="RFC (Prioridad alta)" error={rfcError}>
          <Input id="rule-rfc" name="matchRfc" type="text" maxLength={13} autoComplete="off" spellCheck={false} disabled={isReadOnly} aria-invalid={Boolean(rfcError)} value={matchRfc} onChange={(e) => setMatchRfc(e.target.value.toUpperCase())} placeholder="Ej. PRO180214A99" className="font-mono uppercase" />
        </FormField>
        <FormField htmlFor="rule-clave" label="ClaveProdServ SAT" error={claveError}>
          <Input id="rule-clave" type="text" maxLength={10} disabled={isReadOnly} aria-invalid={Boolean(claveError)} value={matchClaveProdServ} onChange={(e) => setMatchClaveProdServ(e.target.value.toUpperCase())} placeholder="Ej. 81112501" className="font-mono" />
        </FormField>
        <FormField htmlFor="rule-uso" label="Uso CFDI">
          <Input id="rule-uso" type="text" maxLength={5} disabled={isReadOnly} value={matchUsoCfdi} onChange={(e) => setMatchUsoCfdi(e.target.value.toUpperCase())} placeholder="Ej. G03" className="font-mono uppercase" />
        </FormField>
        <FormField htmlFor="rule-account" label="Cuenta Operativa">
          {!isReadOnly && affectableAccounts.length > 0 ? (
            <AccountPickerCombobox
              id="rule-account"
              accounts={affectableAccounts}
              value={operationAccountId}
              onChange={(accountId) => {
                const found = affectableAccounts.find((a) => a.id === accountId);
                if (found) setOperationAccountCode(found.code);
              }}
              ariaLabel="Cuenta Operativa"
              placeholder="Buscar por código o nombre..."
            />
          ) : (
            <Input id="rule-account" type="text" disabled={isReadOnly} value={operationAccountCode} onChange={(e) => setOperationAccountCode(e.target.value)} className="font-mono" />
          )}
        </FormField>
        <FormField
          htmlFor="rule-counter-account"
          label="Contrapartida (Opc.)"
          labelExtra={
            counterAccountCode && !isReadOnly ? (
              <button
                type="button"
                onClick={() => setCounterAccountCode('')}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                <X className="w-2.5 h-2.5" aria-hidden="true" />
                Automática
              </button>
            ) : undefined
          }
        >
          {!isReadOnly && validCounterAccounts.length > 0 ? (
            <AccountPickerCombobox
              id="rule-counter-account"
              accounts={validCounterAccounts}
              value={counterAccountId}
              onChange={(accountId) => {
                const found = validCounterAccounts.find((a) => a.id === accountId);
                setCounterAccountCode(found?.code ?? '');
              }}
              ariaLabel="Contrapartida opcional"
              placeholder="Automática (PUE/PPD)..."
            />
          ) : (
            <Input id="rule-counter-account" type="text" disabled={isReadOnly} value={counterAccountCode} onChange={(e) => setCounterAccountCode(e.target.value)} placeholder="Automática (PUE/PPD)" className="font-mono" />
          )}
        </FormField>
        <div className="grid grid-cols-2 gap-2">
          <FormField htmlFor="rule-deductible" label="% Deducible" error={deductibleError}>
            <Input
              id="rule-deductible"
              type="number"
              min={0}
              max={100}
              value={deductiblePct}
              disabled={isReadOnly || direction === 'EMITIDO'}
              aria-invalid={Boolean(deductibleError)}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setDeductiblePct(Number(e.target.value))}
              className={c0}
            />
          </FormField>
          <FormField htmlFor="rule-priority" label="Prioridad (1=↑)" error={priorityError}>
            <Input
              id="rule-priority"
              type="number"
              min={1}
              title="Menor número = mayor prioridad (ej. 10 antes que 20)"
              disabled={isReadOnly}
              aria-invalid={Boolean(priorityError)}
              onWheel={(e) => e.currentTarget.blur()}
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
              className={c0}
            />
          </FormField>
        </div>
      </div>
    </>
  );
}
