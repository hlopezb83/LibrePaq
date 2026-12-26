import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { confirmBankReconciliation, previewBankReconciliation } from '../../lib/bank-review';
import type { BankPeriod, BankProposal } from '../../lib/bank-review';

const btn = 'rounded-lg border border-slate-400 px-3 py-2 text-sm font-semibold disabled:opacity-50';
const field = 'rounded-lg border border-slate-300 p-2 text-sm';
function explanation(x: BankProposal) {
  if (x.exact) return 'Referencia, fecha e importe únicos';
  if (x.book_date !== x.bank_date) return 'Fecha distinta';
  if (!x.bank_ref?.trim() || !x.book_ref?.trim()) return 'Falta referencia';
  return 'Referencia distinta o coincidencias múltiples';
}
export function BankPreview({ scope, refresh }: { scope: BankPeriod; refresh: () => void }) {
  const q = useQuery({
    queryKey: ['erp27-bank', scope],
    queryFn: () => previewBankReconciliation(scope),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [ids, select] = useState<string[]>([]),
    [reason, setReason] = useState('');
  const [single, setSingle] = useState<BankProposal>();
  const confirm = useMutation({
    mutationFn: (input: { rows: BankProposal[]; reason: string }) =>
      confirmBankReconciliation(scope, input.rows, input.reason),
    onSettled: async () => {
      select([]);
      setReason('');
      setSingle(undefined);
      await q.refetch();
      refresh();
    },
  });
  const key = (r: BankProposal) => JSON.stringify([r.line_id, r.movement_id, r.token]);
  const rows = q.data ?? [],
    selected = rows.filter((r) => r.exact && ids.includes(key(r)));
  const disabled = confirm.isPending || q.isFetching;
  return (
    <section className="rounded-xl border p-4 space-y-3" aria-label="Propuestas de conciliación">
      <h3 className="font-bold">Propuestas de conciliación</h3>
      <p className="text-sm">
        Misma cuenta, divisa, sentido e importe. Las diferencias de hasta tres días y las ambigüedades requieren
        justificación individual.
      </p>
      {q.isPending && <p role="status">Buscando coincidencias…</p>}
      {(q.isError || confirm.isError) && <p role="alert">{(q.error ?? confirm.error)?.message}</p>}
      {confirm.isSuccess && <p role="status">Vínculos confirmados · {confirm.data.matchedCount}</p>}
      {!q.isError && !q.isFetching && !rows.length && (
        <p>Sin candidatos en esta cuenta. Revisa en el estado bancario si hay pólizas pendientes de clasificación antes de crear otra.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className={btn}
          disabled={disabled}
          onClick={() => {
            setSingle(undefined);
            select([]);
            void q.refetch();
          }}
        >
          Actualizar
        </button>
        <button className={btn} disabled={disabled || q.isError || !rows.some(r => r.exact)} onClick={() => select(rows.filter((r) => r.exact).map(key))}>
          Seleccionar exactas
        </button>
        <button
          className={btn}
          disabled={disabled || !selected.length || selected.length > 500}
          onClick={() => confirm.mutate({ rows: selected, reason: '' })}
        >
          Confirmar selección ({selected.length})
        </button>
      </div>
      <div className="max-h-72 overflow-auto divide-y">
        {rows.map((x) => (
          <div key={key(x)} className="grid gap-1 py-2 text-sm sm:grid-cols-3">
            <div>
              {x.bank_date} · {x.amount.toFixed(2)} {x.currency}
              <br />
              {x.bank_ref} {x.bank_label}
            </div>
            <div>
              Libro · {x.book_date} · {x.book_ref} {x.book_label}
              <br />
              {explanation(x)}
            </div>
            {x.exact ? (
              <label>
                <input
                  type="checkbox"
                  checked={ids.includes(key(x))}
                  disabled={disabled}
                  onChange={(e) => select(e.target.checked ? [...ids, key(x)] : ids.filter((id) => id !== key(x)))}
                />{' '}
                Incluir
              </label>
            ) : (
              <button
                className={btn}
                disabled={disabled}
                onClick={() => {
                  setSingle(x);
                  setReason('');
                }}
              >
                Revisar individualmente
              </button>
            )}
          </div>
        ))}
      </div>
      {single && (
        <div className="space-y-2">
          <p>
            {single.bank_date} · {single.bank_label} → {single.book_date} · {single.book_label} · {single.amount}{' '}
            {single.currency}
          </p>
          <input
            className={field}
            aria-label="Justificación bancaria"
            placeholder="Soporte de la coincidencia"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button className={btn} disabled={disabled || !reason.trim()} onClick={() => confirm.mutate({ rows: [single], reason })}>
            Confirmar este vínculo
          </button>
        </div>
      )}
    </section>
  );
}

export { FiscalInbox } from './FiscalInbox';
