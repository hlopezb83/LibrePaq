import { Select } from '../../components/ui';
import type { useHerramientasBanco } from './ConciliacionToolbar';
import { formatCurrency } from '../../lib/formatters';

type Props = Pick<ReturnType<typeof useHerramientasBanco>, 'effectiveBankId' | 'bankAccounts' | 'setSelectedBankId'>;

export function SelectorCuentaBancaria({ effectiveBankId, bankAccounts, setSelectedBankId }: Props) {
  return (
    <Select
      id="bank-acc-select"
      value={effectiveBankId}
      disabled={bankAccounts.length === 0}
      onChange={(e) => setSelectedBankId(e.target.value)}
      containerClassName="w-full min-w-0 sm:min-w-[220px] sm:flex-1"
      className="font-mono font-semibold pr-9"
    >
      {!effectiveBankId && bankAccounts.length > 0 && <option value="">Elige una cuenta bancaria</option>}
      {bankAccounts.length === 0 ? (
        <option value="">Sin cuentas disponibles. Revisa el catálogo y la vigencia.</option>
      ) : (
        bankAccounts.map((b) => (
          <option key={b.id} value={b.id}>
            {b.code} — {b.name} · {b.currency ?? 'MXN'} (Saldo contable MXN {formatCurrency(b.finalBalance)})
          </option>
        ))
      )}
    </Select>
  );
}
