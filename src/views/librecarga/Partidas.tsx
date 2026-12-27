import { TableShell } from '../../components/ui';
import type { Plan } from '../../lib/librecarga/types';
import { money } from './comun';
import { c0, c1, c155, c191, c85 } from '../../components/ui/cls';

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
      <p className='wrap-anywhere text-[13px] font-semibold text-slate-800'>{shown.poliza.concepto}</p>
      {shown.document && (
        <p className='wrap-anywhere text-xs text-slate-600'>
          Comprobante de bóveda · <span className={c191}>{shown.document.uuid}</span> ·{' '}
          <span className={c0}>{money(shown.document.amount, shown.document.currency)}</span>
        </p>
      )}
      {rows.length
        ? (
          <div className='@container text-xs tabular-nums'>
            <ol aria-label='Partidas propuestas en pesos mexicanos' className='space-y-3 @[44rem]:hidden'>
              {rows.map((row, i) => (
                <li key={i} className='rounded-xl border border-slate-200 p-3 wrap-anywhere'>
                  <p className='text-[11px] text-slate-500'>Cuenta</p>
                  <p className='font-mono font-semibold text-slate-900'>{row.cuenta}</p>
                  <p className='mt-1 text-slate-600'>Referencia · <span className='font-mono'>{row.referencia}</span></p>
                  {row.regla}
                  <dl className='mt-2 space-y-1 border-t border-slate-200 pt-2'>
                    {[
                      ['Cargo MXN', row.cargo],
                      ['Abono MXN', row.abono],
                      ['Divisa / TC', row.divisa],
                    ].map(([label, value]) => (
                      <div key={label} className='flex flex-wrap justify-between gap-x-3'>
                        <dt className='text-slate-600'>{label}</dt>
                        <dd className='ml-auto text-right font-mono font-medium text-slate-900'>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ol>
            <TableShell caption='Partidas propuestas en pesos mexicanos' className='hidden @[44rem]:block' tableClassName='text-xs [&_td]:p-2 [&_th]:p-2'>
              <thead className={c85}>
                <tr>
                  <th className='font-semibold'>Cuenta</th>
                  <th className='font-semibold'>Referencia</th>
                  <th className='text-right font-semibold'>Cargo MXN</th>
                  <th className='text-right font-semibold'>Abono MXN</th>
                  <th className='font-semibold'>Divisa / TC</th>
                </tr>
              </thead>
              <tbody className='divide-y divide-slate-200 wrap-anywhere'>
                {rows.map((row, i) => (
                  <tr key={i}>
                    <td className='font-mono'>{row.cuenta}</td>
                    <td><span className='font-mono'>{row.referencia}</span>{row.regla}</td>
                    <td className={c155}>{row.cargo}</td>
                    <td className={c155}>{row.abono}</td>
                    <td className={c0}>{row.divisa}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          </div>
        )
        : (
          <p className={c1}>
            {reversal
              ? 'Se invertirá la póliza original en el período seleccionado.'
              : 'Se conservará el vínculo como evidencia sin crear movimientos.'}
          </p>
        )}
    </>
  );
}
