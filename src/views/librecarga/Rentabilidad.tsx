import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SectionCard, TableShell } from '../../components/ui';
import { pageSize, profit } from '../../lib/librecarga/servicio';
import { message, money, Pager } from './comun';
import { c0, c1, c103, c155, c42, c5, c85 } from '../../components/ui/cls';

export function Rentabilidad({ company }: { company: string }) {
  const [page, setPage] = useState(0);
  const q = useQuery({ queryKey: ['lc', company, 'profit', page], queryFn: () => profit(company, page) });
  return (
    <SectionCard title='Rentabilidad por embarque'>
      {q.error
        ? <p role='alert' className={c5}>{message(q.error)}</p>
        : q.isPending
        ? <p className={c1}>Cargando rentabilidad…</p>
        : !q.data.rows.length
        ? <p className={c1}>Sin partidas aprobadas distribuidas a embarques.</p>
        : (
          <div className='@container space-y-3'>
            <ul className='grid gap-3 @[36rem]:grid-cols-2 @[52rem]:hidden' aria-label='Rentabilidad por embarque y segmento'>
              {q.data.rows.map((r, i) => (
                <li key={i} className='rounded-xl border border-slate-200 p-3 text-xs wrap-anywhere'>
                  <p className='font-mono font-semibold text-slate-900'>{r.reference}</p>
                  <p className='text-slate-600'>{r.mode} · <span className={c0}>{r.ejercicio}-{r.periodo}</span></p>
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
                <tr className={c85}>
                  <th className='sticky left-0 z-10 bg-slate-50 font-semibold dark:bg-slate-900'>Embarque</th>
                  <th className='font-semibold'>Segmento</th>
                  <th className='font-semibold'>Modo</th>
                  <th className='font-semibold'>Período</th>
                  <th className='text-right font-semibold'>Ingresos</th>
                  <th className='text-right font-semibold'>Costos</th>
                  <th className='text-right font-semibold'>Utilidad MXN</th>
                </tr>
              </thead>
              <tbody className={c42}>
                {q.data.rows.map((r, i) => (
                  <tr key={i}>
                    <td className='sticky left-0 bg-white font-mono font-medium wrap-anywhere dark:bg-slate-900'>{r.reference}</td>
                    <td className='wrap-anywhere'>{r.segment}</td>
                    <td className='wrap-anywhere'>{r.mode}</td>
                    <td className={c103}>{r.ejercicio}-{r.periodo}</td>
                    <td className={c155}>{money(r.revenue)}</td>
                    <td className={c155}>{money(r.costs)}</td>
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
