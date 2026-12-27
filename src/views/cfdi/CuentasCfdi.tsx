import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { FormField } from '../../components/ui';
import { isBankAccount } from '../../shared/bank-registry';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';
import type { useContabilizarCfdi } from './CfdiContabilizarModal';
import { c225 } from '../../components/ui/cls';

type Estado = ReturnType<typeof useContabilizarCfdi>;

type Props = {
  estado: Estado;
};

export function CuentasCfdi({
  estado
}: Props) {
  const {
    setOperationAccountCode, setCounterAccountCode, affectableAccounts, isWriteBlocked,
    userEditedOpRef, userEditedCounterRef, selectedOpAccountId, counterAccounts,
    selectedCounterAccountId, opLabel, counterLabel, previewError
  } = estado;
  return (
    <div className={c225}>
      <FormField label={opLabel} htmlFor="auto-op-account">
        <AccountPickerCombobox
          id="auto-op-account"
          disabled={isWriteBlocked}
          accounts={bankChoiceRequired(affectableAccounts) ? affectableAccounts.filter(a => !isBankAccount(a)) : affectableAccounts}
          value={selectedOpAccountId}
          ariaLabel={opLabel}
          onChange={(accountId) => {
            if (isWriteBlocked) return;
            const found = affectableAccounts.find((a) => a.id === accountId);
            if (found) {
              userEditedOpRef.current = true;
              setOperationAccountCode(found.code);
            }
          }}
        />
      </FormField>

      <FormField label={counterLabel} htmlFor="auto-counter-account">
        <AccountPickerCombobox
          id="auto-counter-account"
          disabled={isWriteBlocked}
          accounts={counterAccounts}
          value={selectedCounterAccountId}
          ariaLabel={counterLabel}
          onChange={(accountId) => {
            if (isWriteBlocked) return;
            const found = affectableAccounts.find((a) => a.id === accountId);
            if (found) {
              userEditedCounterRef.current = true;
              setCounterAccountCode(found.code);
            }
          }}
        />
      </FormField>
      {previewError && <p role="alert" className="sm:col-span-2 text-sm text-amber-900">{previewError}</p>}
    </div>
  );
}
