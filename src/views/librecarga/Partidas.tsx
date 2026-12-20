import type { Plan } from '../../lib/librecarga/types';
import { money } from './comun';

export function Partidas(
  { shown, currency, reversal }: { shown: Plan; currency: string; reversal: boolean },
) {
  const rows = shown.movements.map((m) => ({
    cuenta: m.accountCode + ' · ' + m.accountName,
    referencia: m.referencia,
    regla: m.reclassRule && (
      <p className='mt-1 text-xs'>
        {m.concepto !== m.referencia && m.concepto + ' · '}
        Regla {m.reclassRule.id} · v{m.reclassRule.version}
      </p>
    ),
    cargo: money(m.cargo),
    abono: money(m.abono),
    divisa: m.tipoCambio
      ? (m.cargoMe || m.abonoMe || 0) + ' ' + (m.monedaOrigen || currency) + ' / ' + m.tipoCambio
      : '—',
  }));
  return (
    <>
      <p className='wrap-anywhere font-semibold'>{shown.poliza.concepto}</p>
      {shown.document && (
        <p className='wrap-anywhere'>
          Comprobante de bóveda · {shown.document.uuid} ·{' '}
          {money(shown.document.amount, shown.document.currency)}
        </p>
      )}
      {rows.length
        ? (
          <div className='@container text-sm tabular-nums'>
            <ol aria-label='Partidas propuestas en pesos mexicanos' className='space-y-3 @[44rem]:hidden'>
              {rows.map((row, i) => (
                <li key={i} className='rounded-lg border border-slate-200 p-3 wrap-anywhere'>
                  <p className='text-xs text-slate-600'>Cuenta</p>
                  <p className='font-semibold'>{row.cuenta}</p>
                  <p className='mt-1 text-slate-600'>Referencia · {row.referencia}</p>
                  {row.regla}
                  <dl className='mt-2 space-y-1 border-t border-slate-200 pt-2'>
                    {[
                      ['Cargo MXN', row.cargo],
                      ['Abono MXN', row.abono],
                      ['Divisa / TC', row.divisa],
                    ].map(([label, value]) => (
                      <div key={label} className='flex flex-wrap justify-between gap-x-3'>
                        <dt>{label}</dt>
                        <dd className='ml-auto text-right font-medium'>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ol>
            <table className='hidden w-full text-left @[44rem]:table [&_td]:p-2 [&_th]:p-2'>
              <caption className='sr-only'>Partidas propuestas en pesos mexicanos</caption>
              <thead className='bg-slate-50'>
                <tr>
                  <th>Cuenta</th>
                  <th>Referencia</th>
                  <th className='text-right'>Cargo MXN</th>
                  <th className='text-right'>Abono MXN</th>
                  <th>Divisa / TC</th>
                </tr>
              </thead>
              <tbody className='divide-y divide-slate-200 wrap-anywhere'>
                {rows.map((row, i) => (
                  <tr key={i}>
                    <td>{row.cuenta}</td>
                    <td>{row.referencia}{row.regla}</td>
                    <td className='text-right whitespace-nowrap'>{row.cargo}</td>
                    <td className='text-right whitespace-nowrap'>{row.abono}</td>
                    <td>{row.divisa}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
        : (
          <p>
            {reversal
              ? 'Se invertirá la póliza original en el período seleccionado.'
              : 'Se conservará el vínculo como evidencia sin crear movimientos.'}
          </p>
        )}
    </>
  );
}
