import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SectionCard } from '../../components/ui';
import { pageSize, profit } from '../../lib/librecarga/servicio';
import { message, money, Pager } from './comun';

export function Rentabilidad({ company }: { company: string }) {
  const [page, setPage] = useState(0);
  const q = useQuery({ queryKey: ['lc', company, 'profit', page], queryFn: () => profit(company, page) });
  return (
    <SectionCard title='Rentabilidad por embarque'>
      {q.error
        ? <p role='alert'>{message(q.error)}</p>
        : q.isPending
        ? <p>Cargando rentabilidad…</p>
        : !q.data.rows.length
        ? <p>Sin partidas aprobadas distribuidas a embarques.</p>
        : (
          <div className='space-y-3'>
            <ul className='space-y-3 sm:hidden' aria-label='Rentabilidad por embarque y segmento'>
              {q.data.rows.map((r, i) => (
                <li key={i} className='rounded-lg border p-3 text-sm'>
                  <p className='break-words font-semibold'>{r.reference}</p>
                  <p className='break-words'>{r.mode} · {r.ejercicio}-{r.periodo}</p>
                  <p className='mt-1 break-words'>Segmento · {r.segment}</p>
                  <dl className='mt-2 space-y-1 border-t pt-2 tabular-nums'>
                    {[
                      ['Ingresos', money(r.revenue)],
                      ['Costos', money(r.costs)],
                      ['Utilidad', money(r.profit)],
                    ].map(([label, value]) => (
                      <div key={label} className='flex flex-wrap justify-between gap-x-2 last:font-semibold'>
                        <dt>{label}</dt>
                        <dd className='ml-auto break-all text-right'>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            <div className='hidden overflow-x-auto sm:block' role='region' aria-label='Rentabilidad por embarque y segmento' tabIndex={0}>
              <table className='w-full whitespace-nowrap text-sm text-left tabular-nums [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2'>
                <thead>
                  <tr>
                    <th className='sticky left-0 z-10 bg-slate-50 dark:bg-slate-900'>Embarque</th>
                    <th>Segmento</th>
                    <th>Modo</th>
                    <th>Período</th>
                    <th className='text-right'>Ingresos</th>
                    <th className='text-right'>Costos</th>
                    <th className='text-right'>Utilidad MXN</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.rows.map((r, i) => (
                    <tr key={i}>
                      <td className='sticky left-0 bg-white dark:bg-slate-900 font-medium'>{r.reference}</td>
                      <td>{r.segment}</td>
                      <td>{r.mode}</td>
                      <td>{r.ejercicio}-{r.periodo}</td>
                      <td className='text-right'>{money(r.revenue)}</td>
                      <td className='text-right'>{money(r.costs)}</td>
                      <td className='text-right'>{money(r.profit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} size={pageSize} total={q.data.count} change={setPage} />
          </div>
        )}
    </SectionCard>
  );
}
