import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { LABEL_CLASS } from '../../components/ui';
import type { PadronProveedoresFormProps } from './PadronProveedoresForm';

type PadronCuentasProps = Pick<PadronProveedoresFormProps,
  'isReadOnly' | 'affectableAccounts' | 'tpRol' | 'setTpContrapartidaAcc' |
  'setTpExpenseAcc'
> & {
  selectedExpenseAccountId: string;
  selectedContrapartidaId: string;
};

export function PadronCuentas({
  isReadOnly, affectableAccounts, tpRol, setTpContrapartidaAcc, setTpExpenseAcc,
  selectedExpenseAccountId, selectedContrapartidaId
}: PadronCuentasProps) {
  return (
    <>
      <div className="lg:col-span-2">
        <span className={LABEL_CLASS}>Cuenta Gasto / Operación</span>
        <div className={isReadOnly ? 'pointer-events-none opacity-60' : undefined} aria-disabled={isReadOnly || undefined}>
          <AccountPickerCombobox
            disabled={isReadOnly}
            accounts={affectableAccounts}
            value={selectedExpenseAccountId}
            onChange={(accountId) => {
              if (isReadOnly) return;
              const found = affectableAccounts.find((acc) => acc.id === accountId);
              if (found) setTpExpenseAcc(found.code);
            }}
            ariaLabel="Cuenta Gasto / Operación"
            placeholder="Buscar cuenta contable..."
          />
        </div>
      </div>

      <div className="lg:col-span-2">
        <span className={LABEL_CLASS}>Contrapartida ({tpRol === 'CLIENTE' ? '105-01-001' : '201-01-001'})</span>
        <div className={isReadOnly ? 'pointer-events-none opacity-60' : undefined} aria-disabled={isReadOnly || undefined}>
          <AccountPickerCombobox
            disabled={isReadOnly}
            accounts={affectableAccounts}
            value={selectedContrapartidaId}
            onChange={(accountId) => {
              if (isReadOnly) return;
              const found = affectableAccounts.find((acc) => acc.id === accountId);
              if (found) setTpContrapartidaAcc(found.code);
            }}
            ariaLabel="Cuenta Contrapartida CxC/CxP"
            placeholder="105-01-001 / 201-01-001..."
          />
        </div>
      </div>
    </>
  );
}
