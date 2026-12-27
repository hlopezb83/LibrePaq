import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { closeDetail, concepts, type Breakdown, type DetailRow } from '../../lib/librecarga/conciliacion';
import { kindLabel } from '../../lib/librecarga/types';
import { Journal, originLink } from './Soporte';
import { message, money, statuses } from './comun';
import { c15, c6 } from '../../components/ui/cls';

export function PartidaCierre({ company, line }: { company: string; line: DetailRow }) {
  const [open, toggle] = useState(false);
  const href = line.event_id && originLink(line.event_id);
  return (
    <li className='space-y-1 py-3 wrap-anywhere'>
      <div className='flex flex-wrap items-baseline gap-2'>
        <strong>{line.day || 'Saldo inicial'} · {line.reference || line.code || 'Sin referencia'}</strong>
        {line.amount != null && <span className='tabular-nums'>{money(line.amount)}</span>}
      </div>
      {line.code && <p>Cuenta {line.code}</p>}
      {line.kind && <p>{kindLabel[line.kind]} · {line.status && statuses[line.status]}</p>}
      {line.shipment && <p>Expediente {line.shipment}</p>}
      {line.uuid && <p>UUID {line.uuid}</p>}
      {line.reason && <p>{line.reason}</p>}
      <div className='flex items-center gap-3 flex-wrap'>
        {line.poliza_id && <Button size='sm' variant='secondary' aria-expanded={open} onClick={() => toggle(!open)}>
          {open ? 'Ocultar póliza' : 'Ver póliza'}
        </Button>}
        {href && <a className='text-blue-700 underline' href={href} target='_blank' rel='noopener noreferrer'>
          Abrir en LibreCarga
        </a>}
      </div>
      {open && line.poliza_id && <Journal company={company} id={line.poliza_id} />}
    </li>
  );
}

export function AuxiliarCierre({ company, period, metric }: { company: string; period: string; metric: Breakdown }) {
  const [page, change] = useState(0);
  const detail = useQuery({
    queryKey:['lc',company,'monthly-detail',period,metric,page],
    queryFn: () => closeDetail(company,period,metric,page), retry:false, staleTime:0,
  });
  const title = metric === 'exceptions' ? 'Pendientes de cierre' : 'Auxiliar de LibrePaq · ' + concepts[metric];
  return (
    <section aria-label={title} className='space-y-2 border-t border-slate-200 pt-3 text-xs text-slate-700'>
      <h3 className={c15}>{title} · {period}</h3>
      {detail.isError ? <>
        <p role='alert'>{message(detail.error)}</p>
        <Button size='sm' onClick={() => void detail.refetch()}>Reintentar desglose</Button>
      </> : detail.isFetching || !detail.data ? <p role='status'>Cargando desglose…</p> : <>
        {!detail.data.rows.length && <p>Sin registros para esta consulta.</p>}
        <ul className='divide-y'>{detail.data.rows.map((line,i) =>
          <PartidaCierre key={[page,line.poliza_id,line.event_id,i].join(':')} line={line} company={company} />)}</ul>
        {(page > 0 || detail.data.more) && <div className={c6}>
          <Button variant='secondary' size='sm' disabled={!page} onClick={() => change(page - 1)}>Anterior</Button>
          <span>Página {page + 1}</span>
          <Button variant='secondary' size='sm' disabled={!detail.data.more} onClick={() => change(page + 1)}>Siguiente</Button>
        </div>}
      </>}
    </section>
  );
}
