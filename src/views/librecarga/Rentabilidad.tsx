import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SectionCard, TableShell } from '../../components/ui';
import { pageSize, profit } from '../../lib/librecarga/servicio';
import { message, money, Pager } from './comun';

export function Rentabilidad({ company }: { company: string }) {
  const [page, setPage] = useState(0);
  const q = useQuery({ queryKey: ['lc', company, 'profit', page], queryFn: () => profit(company, page) });
  return (
    <SectionCard title='Rentabilidad por embarque'>
      {q.error
        ? <p role='alert' className='rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800'>{message(q.error)}</p>
        : q.isPending
        ? <p className='text-xs text-slate-600'>Cargando rentabilidad…</p>
        : !q.data.rows.length
        ? <p className='text-xs text-slate-600'>Sin partidas aprobadas distribuidas a embarques.</p>
        : (
          <div className='@container space-y-3'>
            <ul className='grid gap-3 @[36rem]:grid-cols-2 @[52rem]:hidden' aria-label='Rentabilidad por embarque y segmento'>
              {q.data.rows.map((r, i) => (
                <li key={i} className='rounded-xl border border-slate-200 p-3 text-xs wrap-anywhere'>
                  <p className='font-mono font-semibold text-slate-900'>{r.reference}</p>
                  <p className='text-slate-600'>{r.mode} · <span className='font-mono tabular-nums'>{r.ejercicio}-{r.periodo}</span></p>
                  <p className='mt-1 text-slate-600'>Segmento · {r.segment}</p>
                  <dl className='mt-2 space-y-1 border-t border-slate-200 pt-2 tabular-nums'>
                    {[
                      ['Ingresos', money(r.revenue)],
                      ['Costos', money(r.costs)],
                      ['Utilidad', money(r.profit)],
                    ].map(([label, value]) => (
                      <div key={label} className='flex flex-wrap justify-between gap-x-2 last:font-semibold'>
                        <dt className='text-slate-600'>{label}</dt>
                        <dd className='ml-auto text-right font-mono tabular-nums'>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            <TableShell caption='Rentabilidad por embarque y segmento' className='hidden @[52rem]:block' tableClassName='text-xs tabular-nums [&_td]:p-2 [&_th]:p-2'>
              <thead>
                <tr className='border-b border-slate-200 bg-slate-50 text-slate-600'>
                  <th className='sticky left-0 z-10 bg-slate-50 font-semibold dark:bg-slate-900'>Embarque</th>
                  <th className='font-semibold'>Segmento</th>
                  <th className='font-semibold'>Modo</th>
                  <th className='font-semibold'>Período</th>
                  <th className='text-right font-semibold'>Ingresos</th>
                  <th className='text-right font-semibold'>Costos</th>
                  <th className='text-right font-semibold'>Utilidad MXN</th>
                </tr>
              </thead>
              <tbody className='divide-y divide-slate-200'>
                {q.data.rows.map((r, i) => (
                  <tr key={i}>
                    <td className='sticky left-0 bg-white font-mono font-medium wrap-anywhere dark:bg-slate-900'>{r.reference}</td>
                    <td className='wrap-anywhere'>{r.segment}</td>
                    <td className='wrap-anywhere'>{r.mode}</td>
                    <td className='font-mono tabular-nums whitespace-nowrap'>{r.ejercicio}-{r.periodo}</td>
                    <td className='text-right font-mono tabular-nums whitespace-nowrap'>{money(r.revenue)}</td>
                    <td className='text-right font-mono tabular-nums whitespace-nowrap'>{money(r.costs)}</td>
                    <td className='text-right font-mono tabular-nums whitespace-nowrap font-semibold'>{money(r.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pager page={page} size={pageSize} total={q.data.count} change={setPage} />
          </div>
        )}
    </SectionCard>
  );
}
