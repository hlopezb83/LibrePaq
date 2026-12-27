import type { Proposal, ReviewOptions } from '../../lib/librecarga/types';
import { input, message, money } from './comun';

export function SaldoApertura({ p, accountLabel, error, options, change }: {
  p: Proposal;
  accountLabel: string;
  error: Error | null;
  options: ReviewOptions;
  change: (next: Partial<ReviewOptions>) => void;
}) {
  const data = p.data;
  return (
    <div className='rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs text-slate-700'>
      <p>Auxiliar de cotejo <strong>{accountLabel}</strong></p>
      {error && <p role='alert'>{message(error)}</p>}
      <p>
        Saldo al inicio de la integración ({data.cutoff}) ·{' '}
        {money(data.openAmount ?? 0, data.currency)}. Saldo contable de la cuenta{' '}
        {data.existingBalance == null ? 'pendiente de cotejo' : money(data.existingBalance)}.
      </p>
      {p.source.startsWith('opening:') && (
        <p>La apertura registra la diferencia de saldo. La conciliación queda pendiente hasta cotejar el extracto.</p>
      )}
      {!p.source.startsWith('opening:') && (
        <label className='block'>
          Saldo documental faltante ({data.currency})<input
            className={input}
            type='number'
            min='0'
            step='0.01'
            value={options.openingAmount ?? ''}
            onChange={(e) =>
              change({ openingAmount: e.target.value === '' ? undefined : Number(e.target.value) })}
          />
        </label>
      )}
      <label className='flex items-start gap-2 text-xs text-slate-700'>
        <input
          type='checkbox'
          className='mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-700 accent-blue-700'
          checked={options.openingVerified}
          onChange={(e) => change({ openingVerified: e.target.checked })}
        />{' '}
        Verifiqué en bóveda, pólizas y saldos el importe faltante al inicio de la integración.
      </label>
    </div>
  );
}
