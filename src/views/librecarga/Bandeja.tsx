import type { UseQueryResult } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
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
        <label className='block'>
          Estado<select
            className={input}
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
          ? <p role='alert'>No se pudo consultar la bandeja. Pulsa Actualizar para volver a consultar. {message(q.error)}</p>
          : q.isPending || relocating
          ? <p role='status'>Cargando propuestas…</p>
          : q.data.rows.length
          ? (
            <>
              <div className='overflow-x-auto'>
                {q.isFetching && <p role="status">Actualizando la lista. Se muestran los resultados de la consulta anterior.</p>}
                <table className='block w-full text-left text-sm sm:table'>
                  <thead className='sr-only sm:not-sr-only'>
                    <tr>
                      <th>Fecha</th>
                      <th>Origen</th>
                      <th>Referencia</th>
                      <th className='text-right'>Importe</th>
                      <th className='px-2'>Estado</th>
                      <th>
                        <span className='sr-only'>Revisión</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className='block sm:table-row-group'>
                    {q.data.rows.map((r) => (
                      <tr key={r.id} className='grid grid-cols-2 items-center gap-2 border-t py-3 sm:table-row'>
                        <td className='text-xs sm:text-sm'>
                          {r.data.state === 'cancelled'
                            ? 'Baja · ' + (r.data.cancelledOn || 'Fecha por confirmar')
                            : (r.kind === 'rep' && r.data.state === 'active' ? 'Alta · ' : '') + r.data.date}
                        </td>
                        <td className='text-right sm:text-left'>{kindLabel[r.kind]}</td>
                        <td className='break-all font-medium sm:font-normal'>{r.data.reference}</td>
                        <td className='text-right tabular-nums'>{money(r.data.amount, r.data.currency)}</td>
                        <td className='font-medium sm:px-2'>
                          {statuses[r.status]}
                          <span className="block text-xs font-normal text-slate-600">Versión {r.version}</span>
                        </td>
                        <td className='text-right'>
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
                </table>
              </div>
              <Pager
                page={page}
                total={q.data.count}
                size={pageSize}
                change={onPage}
              />
            </>
          )
          : <p role="status">{filter !== 'all' ? 'No hay propuestas para este estado. Selecciona Todos los estados para consultar la bandeja completa.'
            : connected ? 'Aún no hay propuestas. Revisa la última comunicación de LibreCarga. Los estados de cuenta se consultan en Conciliación bancaria.'
            : 'No hay propuestas en el historial.'}</p>}
      </div>
    </SectionCard>
  );
}

function isStatus(key: string): key is Proposal['status'] {
  return Object.hasOwn(statuses, key);
}
