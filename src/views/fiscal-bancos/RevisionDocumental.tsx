import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getButtonClasses } from '../../components/ui';
import { confirmBankReconciliation, previewBankReconciliation } from '../../lib/bank-review';
import type { BankPeriod, BankProposal } from '../../lib/bank-review';

const inputClass = 'rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';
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
    <section className="space-y-3 rounded-2xl border border-slate-300/90 bg-white p-4 text-xs text-slate-800 shadow-2xs" aria-label="Propuestas de conciliación">
      <h3 className="text-sm font-bold text-slate-900">Propuestas de conciliación</h3>
      <p className="text-xs leading-relaxed text-slate-600">
        Misma cuenta, divisa, sentido e importe. Las diferencias de hasta tres días y las ambigüedades requieren
        justificación individual.
      </p>
      {q.isPending && <p role="status" className="text-xs text-slate-600">Buscando coincidencias…</p>}
      {(q.isError || confirm.isError) && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">{(q.error ?? confirm.error)?.message}</p>}
      {confirm.isSuccess && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">Vínculos confirmados · <span className="font-mono tabular-nums font-semibold">{confirm.data.matchedCount}</span></p>}
      {!q.isError && !q.isFetching && !rows.length && (
        <p className="text-xs text-slate-600">Sin candidatos en esta cuenta. Revisa en el estado bancario si hay pólizas pendientes de clasificación antes de crear otra.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className={getButtonClasses('secondary', 'sm')}
          disabled={disabled}
          onClick={() => {
            setSingle(undefined);
            select([]);
            void q.refetch();
          }}
        >
          Actualizar
        </button>
        <button className={getButtonClasses('secondary', 'sm')} disabled={disabled || q.isError || !rows.some(r => r.exact)} onClick={() => select(rows.filter((r) => r.exact).map(key))}>
          Seleccionar exactas
        </button>
        <button
          className={getButtonClasses('primary', 'sm')}
          disabled={disabled || !selected.length || selected.length > 500}
          onClick={() => confirm.mutate({ rows: selected, reason: '' })}
        >
          Confirmar selección ({selected.length})
        </button>
      </div>
      <div className="max-h-72 divide-y divide-slate-200 overflow-auto">
        {rows.map((x) => (
          <div key={key(x)} className="grid items-center gap-2 py-2.5 text-xs sm:grid-cols-3">
            <div>
              <span className="font-mono tabular-nums font-semibold text-slate-900">{x.bank_date} · {x.amount.toFixed(2)} {x.currency}</span>
              <br />
              <span className="text-slate-600"><span className="font-mono">{x.bank_ref}</span> {x.bank_label}</span>
            </div>
            <div>
              Libro · <span className="font-mono tabular-nums">{x.book_date}</span> · <span className="font-mono">{x.book_ref}</span> {x.book_label}
              <br />
              <span className="text-slate-600">{explanation(x)}</span>
            </div>
            {x.exact ? (
              <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 accent-blue-700"
                  checked={ids.includes(key(x))}
                  disabled={disabled}
                  onChange={(e) => select(e.target.checked ? [...ids, key(x)] : ids.filter((id) => id !== key(x)))}
                />{' '}
                Incluir
              </label>
            ) : (
              <button
                className={getButtonClasses('secondary', 'sm', 'justify-self-start')}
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
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
          <p className="text-slate-800">
            <span className="font-mono tabular-nums">{single.bank_date}</span> · {single.bank_label} → <span className="font-mono tabular-nums">{single.book_date}</span> · {single.book_label} · <span className="font-mono tabular-nums font-semibold">{single.amount} {single.currency}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={`${inputClass} min-w-52 flex-1`}
              aria-label="Justificación bancaria"
              placeholder="Soporte de la coincidencia"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <button className={getButtonClasses('primary', 'sm')} disabled={disabled || !reason.trim()} onClick={() => confirm.mutate({ rows: [single], reason })}>
              Confirmar este vínculo
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export { FiscalInbox } from './FiscalInbox';
