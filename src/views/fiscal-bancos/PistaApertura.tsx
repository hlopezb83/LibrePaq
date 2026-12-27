import { useQuery } from '@tanstack/react-query';
import type { BankReconciliationResponse } from '../../shared/types';
import { toCents } from '../../shared/engine/invariants-and-math';
import { statementHistory, type StatementReceipt } from '../../lib/librecarga/estados';
import { formatCurrency } from '../../lib/formatters';
import { verifiedReceipt } from './evidenciaBancaria';

type Props = {
  data: BankReconciliationResponse; actor: string; receipt: StatementReceipt; difference: number;
};

// Los renglones conciliados de meses anteriores pueden estar ocultos en Bancos.
// Comprobamos los acuses del auxiliar sin reconstruir la apertura a partir de la tabla visible.
export async function matchesOpening({ data, receipt, difference }: Props, signal: AbortSignal) {
  const { account, ejercicio: year, periodo } = data;
  if (periodo < 1 || periodo > 12 || account.currency !== 'MXN' || !toCents(difference)) return false;
  const scope = { company: account.companyId, account: account.id, year };
  async function monthReceipt(month: number) {
    const period = { ...scope, month };
    const rows = month === periodo ? [receipt] : await statementHistory(period, signal);
    signal.throwIfAborted();
    return verifiedReceipt(period, account.currency, rows);
  }
  const january = await monthReceipt(1);
  if (january?.opening == null || toCents(january.opening) !== toCents(difference)) return false;
  let closing = january.closing;
  // Acotar las lecturas simultáneas. Los estados sin actividad también deben estar presentes.
  for (let start = 2; start <= periodo; start += 3) {
    const batch = Array.from({ length: Math.min(3, periodo - start + 1) }, (_, i) => monthReceipt(start + i));
    for (const doc of await Promise.all(batch)) {
      if (closing == null || doc?.opening == null || toCents(closing) !== toCents(doc.opening)) return false;
      closing = doc.closing;
    }
  }
  return closing != null;
}

export function PistaApertura(props: Props) {
  const { actor, data, receipt, difference } = props;
  const result = useQuery({
    queryKey: ['bank-reconciliation', data.account.companyId, 'opening', actor, data.account.id,
      data.ejercicio, data.periodo, receipt.id, receipt.version, receipt.support, difference],
    queryFn: ({ signal }) => matchesOpening(props, signal),
    gcTime: 0, retry: false,
  });
  if (!result.isSuccess || result.isFetching || !result.data) return null;
  return <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
    <strong>La diferencia coincide con el saldo inicial de enero de {data.ejercicio} ({formatCurrency(difference)} MXN).</strong>{' '}
    Revisa la apertura del auxiliar {data.account.code} en Libros antes de ajustar saldos.
  </p>;
}
