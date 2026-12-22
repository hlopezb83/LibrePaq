import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { compareClose, concepts, monthlyClose, type Breakdown, type CloseReport } from '../../lib/librecarga/conciliacion';
import { validDate } from '../../lib/librecarga/propuesta';
import { getLastDateForPeriod, getTodayLocalIso } from '../../shared/date-utils';
import type { Company } from '../../shared/types';
import { input, message, money } from './comun';
import { AuxiliarCierre } from './AuxiliarCierre';

type Navigate = (area: 'Excepciones' | 'Bandeja' | 'Configuración' | 'Histórico') => void;
const amount = (value: number | null) => value === null ? 'N/D' : money(value);

export function ResumenCierre({ company, report, navigate }: {
  company: string; report: CloseReport; navigate: Navigate;
}) {
  const [metric, select] = useState<Breakdown>();
  const [now, refresh] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => refresh(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const summary = compareClose(report,now);
  const { coverage: c, origin, period } = report;
  return (
    <div className='space-y-4 text-sm wrap-anywhere'>
      <section aria-label='Estado de la conciliación' className='space-y-1 rounded-lg border p-3'>
        <h3 className='font-semibold'>{summary.verdict}</h3>
        <p>Periodo {report.closed ? 'cerrado' : 'abierto'} · Ejercicio {report.yearClosed ? 'cerrado' : 'abierto'}
          {' '}· {summary.partial ? 'Corte parcial' : 'Fin de mes'} · {period}</p>
        <p>Inicio de la integración {report.cutoff} · {summary.different} rubros con diferencia · {summary.missing} sin comparar</p>
        {origin && <>
          <p>Generado en LibreCarga el {summary.age === null ? 'N/D' : new Date(origin.asOf).toLocaleString('es-MX',{ timeZone:'America/Mexico_City' })}
            {' '}(Ciudad de México) · {summary.age === null ? 'Antigüedad sin comprobar' :
              summary.age < 60 ? 'Hace ' + summary.age + ' min' : 'Hace ' + Math.floor(summary.age/60) + ' h'}</p>
          <p>Cobertura en LibreCarga · {origin.covered} de {origin.sources} fuentes aprobadas o vinculadas
            {' '}· {origin.unacknowledged} sin acuse · {origin.incomplete} incompletas</p>
        </>}
        <p>En LibrePaq · {c.approved} aprobadas · {c.linked} vinculadas · {c.pending} pendientes
          {' '}· {c.blocked} bloqueadas · {c.rejected} rechazadas</p>
      </section>
      <div>
        <table className='block w-full text-left tabular-nums sm:table'>
          <caption className='sr-only'>Comparación de saldos</caption>
          <thead className='sr-only sm:not-sr-only'><tr>
            <th>Rubro</th><th className='text-right'>LibreCarga</th><th className='text-right'>LibrePaq</th>
            <th className='text-right'>Diferencia</th>
          </tr></thead>
          <tbody className='block sm:table-row-group'>
            {summary.rows.map(({ key, left, right, difference }) => (
              <tr key={key} data-metric={key} className='grid gap-1 border-t py-2 sm:table-row'>
                <th scope='row' className='py-2'>
                  <button type='button' className='underline' aria-pressed={metric === key}
                    onClick={() => select(key)}>{concepts[key]}</button>
                </th>
                <td className='text-right'><span className='sm:hidden'>LibreCarga · </span>{amount(left)}</td>
                <td className='text-right'><span className='sm:hidden'>LibrePaq · </span>{amount(right)}</td>
                <td className={'text-right' + (difference ? ' font-semibold text-red-800' : '')}>
                  <span className='sm:hidden'>Diferencia · </span>{amount(difference)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>LibreCarga menos LibrePaq en pesos. La cartera y los bancos son acumulados. Ingresos y costos corresponden al mes.
          N/D indica datos insuficientes. Selecciona un rubro para consultar sus partidas.</p>
      </div>
      <section aria-label='Tareas del contador' className='space-y-2'>
        <h3 className='font-semibold'>Tareas del contador</h3>
        <ul className='list-disc pl-5 space-y-1'>
          {(!origin || summary.stale) && <li>Pide compartir un corte actualizado del {period} desde Conciliación en LibreCarga.</li>}
          {origin && summary.uncovered && <li>Verifica la cobertura y los envíos sin acuse en LibreCarga antes de cerrar.</li>}
          {c.unmapped.length > 0 && <li>Revisa las cuentas de {c.unmapped.map(k => concepts[k]).join(', ')}.</li>}
          {summary.different > 0 && <li>Compara las pólizas del auxiliar con los movimientos de origen en cada rubro con diferencia.</li>}
          {summary.pending > 0 && <li>Comprueba las propuestas pendientes, bloqueadas o rechazadas al corte.</li>}
          {summary.partialStart ? <li>La fecha de inicio no cubre todo el mes. Comprueba por separado los días anteriores al {report.cutoff}.</li>
            : summary.partial && <li>Para revisar el mes completo elige su último día.</li>}
          <li>Contrasta la balanza y la evidencia del periodo. Esta consulta no genera pólizas ni cambia el cierre.</li>
        </ul>
        <div className='flex flex-wrap gap-2'>
          <Button size='sm' variant='secondary' aria-pressed={metric === 'exceptions'}
            onClick={() => select('exceptions')}>Ver pendientes de cierre</Button>
          {summary.pending > 0 && <Button size='sm' variant='secondary' onClick={() => navigate('Bandeja')}>Ir a bandeja</Button>}
          {c.unmapped.length > 0 && <Button size='sm' variant='secondary'
            onClick={() => navigate('Configuración')}>Revisar equivalencias</Button>}
          <Button size='sm' variant='secondary' onClick={() => navigate('Excepciones')}>Ir a excepciones</Button>
          <Button size='sm' variant='secondary' onClick={() => navigate('Histórico')}>Cotejar documentos</Button>
        </div>
      </section>
      {metric && <AuxiliarCierre key={metric} company={company} period={period} metric={metric} />}
    </div>
  );
}

export function Conciliacion({ company, cutoff, navigate }: { company: Company; cutoff: string; navigate: Navigate }) {
  const today = getTodayLocalIso(), end = getLastDateForPeriod(company.currentYear,company.currentPeriod);
  const [period, setPeriod] = useState(end < cutoff ? cutoff : end > today ? today : end);
  const valid = validDate(period) && period >= cutoff && period <= today;
  const q = useQuery({
    queryKey:['lc',company.id,'monthly-close',period,cutoff],
    queryFn: () => monthlyClose(company.id,period), enabled:valid, retry:false, staleTime:0,
  });
  return (
    <SectionCard title='Conciliación y cierre mensual'>
      <p id='lc-dia-comparacion' className='mb-2 text-sm text-slate-600'>
        El corte es el último día que deseas comparar. La integración incluye movimientos desde el {cutoff}.
        Esta consulta no modifica la fecha de inicio ni detiene los envíos.
      </p>
      <div className='flex flex-wrap items-end gap-3 mb-4'>
        <label>Fecha de corte
          <input type='date' aria-describedby='lc-dia-comparacion' className={input} min={cutoff} max={today} value={period}
            onChange={e => setPeriod(e.target.value)} />
        </label>
        <Button size='sm' variant='secondary' disabled={!valid || q.isFetching} onClick={() => void q.refetch()}>
          Actualizar conciliación
        </Button>
      </div>
      {!valid ? <p role='alert'>Elige una fecha del {cutoff} al {today}.</p> :
        q.isError ? <p role='alert'>{message(q.error)}</p> :
        q.isFetching || !q.data ? <p role='status'>Comparando saldos…</p> :
        <ResumenCierre key={period} company={company.id} report={q.data} navigate={navigate} />}
    </SectionCard>
  );
}
