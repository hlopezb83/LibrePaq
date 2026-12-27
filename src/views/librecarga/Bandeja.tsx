import type { UseQueryResult } from '@tanstack/react-query';
import { Button, SectionCard, TableShell } from '../../components/ui';
import { type inbox, pageSize } from '../../lib/librecarga/servicio';
import { kindLabel, type Proposal } from '../../lib/librecarga/types';
import { input, message, money, Pager, statuses } from './comun';

type Filter = Proposal['status'] | 'all';
type Props = {
  q: UseQueryResult<Awaited<ReturnType<typeof inbox>>>;
  connected: boolean;
  relocating: boolean;
  selected?: string;
  filter: Filter;
  page: number;
  refresh: () => void;
  onFilter: (state: Filter) => void;
  onSelect: (id: string) => void;
  onPage: (page: number) => void;
};

export function Bandeja({ q, connected, relocating, selected, filter, page, refresh, onFilter, onSelect, onPage }: Props) {
  return (
    <SectionCard
      title='Propuestas contables'
      actions={
        <Button
          size='sm'
          variant='secondary'
          onClick={refresh}
        >
          Actualizar
        </Button>
      }
    >
      <div className='space-y-3' aria-busy={q.isFetching || relocating}>
        <label className='block text-xs font-medium text-slate-700'>
          Estado<select
            className={input + ' erp-select-standalone'}
            value={filter}
            onChange={(e) => {
              const next = e.target.value;
              if (next === 'all' || isStatus(next)) onFilter(next);
            }}
          >
            <option value='all'>Todos los estados</option>
            {Object.entries(statuses).map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
        </label>
        {q.isError
          ? <p role='alert' className='rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800'>No se pudo consultar la bandeja. Pulsa Actualizar para volver a consultar. {message(q.error)}</p>
          : q.isPending || relocating
          ? <p role='status' className='text-xs text-slate-600'>Cargando propuestas…</p>
          : q.data.rows.length
          ? (
            <>
              <div className='space-y-2'>
                {q.isFetching && <p role="status" className='text-xs text-slate-600'>Actualizando la lista. Se muestran los resultados de la consulta anterior.</p>}
                <TableShell caption='Bandeja de propuestas contables' tableClassName='block text-xs sm:table'>
                  <thead className='sr-only sm:not-sr-only'>
                    <tr className='border-b border-slate-200 bg-slate-50 text-slate-600'>
                      <th className='px-2.5 py-2 font-semibold'>Fecha</th>
                      <th className='px-2.5 py-2 font-semibold'>Origen</th>
                      <th className='px-2.5 py-2 font-semibold'>Referencia</th>
                      <th className='px-2.5 py-2 text-right font-semibold'>Importe</th>
                      <th className='px-2.5 py-2 font-semibold'>Estado</th>
                      <th className='px-2.5 py-2'>
                        <span className='sr-only'>Revisión</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className='block divide-y divide-slate-200 sm:table-row-group'>
                    {q.data.rows.map((r) => (
                      <tr key={r.id} className='grid grid-cols-2 items-center gap-2 py-3 sm:table-row sm:hover:bg-slate-50/70'>
                        <td className='font-mono tabular-nums text-xs sm:px-2.5 sm:py-2'>
                          {r.data.state === 'cancelled'
                            ? 'Baja · ' + (r.data.cancelledOn || 'Fecha por confirmar')
                            : (r.kind === 'rep' && r.data.state === 'active' ? 'Alta · ' : '') + r.data.date}
                        </td>
                        <td className='text-right sm:px-2.5 sm:py-2 sm:text-left'>{kindLabel[r.kind]}</td>
                        <td className='break-all font-mono font-medium sm:px-2.5 sm:py-2 sm:font-normal'>{r.data.reference}</td>
                        <td className='text-right font-mono tabular-nums sm:px-2.5 sm:py-2'>{money(r.data.amount, r.data.currency)}</td>
                        <td className='font-medium sm:px-2.5 sm:py-2'>
                          {statuses[r.status]}
                          <span className="block text-[11px] font-normal text-slate-600 tabular-nums">Versión {r.version}</span>
                        </td>
                        <td className='text-right sm:px-2.5 sm:py-2'>
                          <Button
                            size='sm'
                            variant='ghost'
                            aria-label={'Revisar ' + r.data.reference + ' · ' + statuses[r.status] +
                              (r.data.state === 'cancelled' ? ' · Baja' : '') + ' · versión ' + r.version}
                            aria-expanded={selected === r.id}
                            id={'lc-review-' + r.id}
                            onClick={() => onSelect(r.id)}
                          >
                            Detalle
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
              </div>
              <Pager
                page={page}
                total={q.data.count}
                size={pageSize}
                change={onPage}
              />
            </>
          )
          : <p role="status" className='text-xs text-slate-600'>{filter !== 'all' ? 'No hay propuestas para este estado. Selecciona Todos los estados para consultar la bandeja completa.'
            : connected ? 'Aún no hay propuestas. Revisa la última comunicación de LibreCarga. Los estados de cuenta se consultan en Conciliación bancaria.'
            : 'No hay propuestas en el historial.'}</p>}
      </div>
    </SectionCard>
  );
}

function isStatus(key: string): key is Proposal['status'] {
  return Object.hasOwn(statuses, key);
}
