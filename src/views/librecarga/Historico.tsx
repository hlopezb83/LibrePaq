import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { pageSize } from '../../lib/librecarga/consultas';
import { historyLabels, historyReport, type HistoryFilter, type HistoryRow } from '../../lib/librecarga/historico';
import { kindLabel } from '../../lib/librecarga/types';
import { input, message, months, Pager, statuses } from './comun';
import { originLink } from './Soporte';

const xmlLabels = {
  same: 'XML idéntico', different: 'El XML difiere', origin: 'XML solo en origen',
  vault: 'XML solo en Bóveda', none: 'Sin XML para cotejar',
};
const nextStep = {
  candidate: 'Confirma el RFC y el XML en LibreCarga antes de corregir el UUID y reprocesar.',
  ambiguous: 'Revisa cada coincidencia. El folio por sí solo no acredita el vínculo.',
  cancellation_conflict: 'Comprueba la vigencia y la póliza. En una sustitución, revisa la relación 04 y la baja anterior.',
  mismatch: 'Coteja fecha, importe, moneda, paridad, contraparte y relaciones con el documento original.',
  review: 'Verifica el soporte y la última versión en la bandeja.',
  missing: 'Revisa el original y sus datos antes de incorporarlo a la Bóveda.',
  pending: 'Consulta la propuesta y su evidencia en la bandeja.',
  foreign_pdf: 'Comprueba el PDF original y la identidad fiscal del proveedor.',
  vault_only: 'Verifica si corresponde a una operación fuera de LibreCarga.',
  linked: 'Conserva la póliza existente.',
  cancelled: 'La baja ya consta en la Bóveda.',
};

function HistoricalRecord({ row }: { row: HistoryRow }) {
  const origin = row.id && originLink(row.id);
  const differs = row.sat && row.checkedAt && row.verified && row.sat.toUpperCase() !== row.verified.toUpperCase();
  return (
    <li className='grid items-start gap-3 py-4 text-xs text-slate-700 wrap-anywhere md:grid-cols-[1fr_1.25fr_1.4fr]'>
      <div>
        <strong>{row.reference || row.uuid}</strong>
        <p>{row.kind ? kindLabel[row.kind] : 'CFDI en Bóveda'} · {row.date}</p>
        {row.status && <p>{statuses[row.status]} · versión {row.version}</p>}
        {row.journalFolio != null && <p>Póliza {row.journalType} {row.journalFolio}</p>}
        {origin && <a className="inline-block py-1 text-blue-800 underline" target="_blank" rel="noopener noreferrer"
          href={origin} aria-label={'Abrir ' + (row.reference || row.uuid) + ' en LibreCarga en otra pestaña'}>
          Abrir origen en LibreCarga
        </a>}
      </div>
      <div className='space-y-1'>
        {row.uuid && <p className='font-mono text-xs'>{row.uuid}</p>}
        {row.activeUses + row.cancelledUses > 1 && (
          <p className='rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950'>
            UUID compartido · {row.activeUses} {row.activeUses === 1 ? 'fuente activa' : 'fuentes activas'} y {row.cancelledUses} de baja.
            Identifica la operación vigente antes de considerar una reversión.
          </p>
        )}
        <p>{xmlLabels[row.xml]}</p>
        {row.sat && <p>Estado en Bóveda · {row.sat}</p>}
        {row.checkedAt && row.verified
          ? <p>Verificación SAT · {row.verified} · {row.checkedAt.slice(0, 10)}</p>
          : row.sat && <p>Sin verificación SAT registrada</p>}
        {differs && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          La Bóveda y la última verificación del SAT difieren. Actualiza la vigencia antes de decidir sobre la póliza.
        </p>}
        {row.confirmed !== null && (
          <p>{row.confirmed ? 'Origen confirmó la baja fiscal' : 'Baja sin confirmar. La papelera no acredita una cancelación.'}</p>
        )}
        {row.candidateCount > 0 && (
          <div>
            <p>Posibles CFDI ({row.candidateCount})</p>
            {row.candidates.map((uuid) => <p className='text-xs font-mono' key={uuid}>{uuid}</p>)}
            {row.candidateCount > row.candidates.length && <p>Consulta los demás en la Bóveda.</p>}
          </div>
        )}
      </div>
      <div className='space-y-1'>
        <strong>{historyLabels[row.category]}</strong>
        <p>{nextStep[row.category]}</p>
        {row.reason && <p className='text-slate-600 dark:text-slate-300'>{row.reason}</p>}
      </div>
    </li>
  );
}

export function Historico({ company, year }: { company: string; year: number }) {
  const [month, setMonth] = useState(0);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [page, setPage] = useState(0);
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const q = useQuery({
    queryKey: ['lc', company, 'history', year, month, filter, page, search],
    queryFn: () => historyReport({
      p_company: company, p_year: year, p_month: month, p_filter: filter, p_page: page, p_search: search,
    }),
    staleTime: 0,
  });
  return (
    <SectionCard title={'Cruce documental · ' + year}>
      <p className='text-xs text-slate-600'>
        Consulta de solo lectura. Compara la última versión recibida con la Bóveda.
        Los candidatos por folio siguen separados hasta confirmar el UUID.
      </p>
      <form className='my-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_2fr_2fr_auto]'
        onSubmit={(e) => {
          e.preventDefault();
          if (page === 0 && draft.trim() === search) void q.refetch();
          setPage(0);
          setSearch(draft.trim());
        }}>
        <label className='text-xs font-medium text-slate-700'>Mes
          <select className={input + ' erp-select-standalone'} value={month} onChange={(e) => {
            setMonth(Number(e.target.value));
            setPage(0);
          }}>
            {months.map((name, n) => <option key={name} value={n}>{name}</option>)}
          </select>
        </label>
        <label className='text-xs font-medium text-slate-700'>Resultado
          <select className={input + ' erp-select-standalone'} value={filter} onChange={(e) => {
            const value = e.target.value;
            if (value === 'all' || Object.hasOwn(historyLabels, value)) setFilter(value as HistoryFilter);
            setPage(0);
          }}>
            <option value='all'>Todos los resultados</option>
            {Object.entries(historyLabels).map(([value, label]) => (
              <option key={value} value={value}>{label} ({q.data?.counts[value as HistoryRow['category']] ?? 0})</option>
            ))}
          </select>
        </label>
        <label className='text-xs font-medium text-slate-700'>UUID, referencia o folio de póliza
          <input type='search' className={input} maxLength={128} value={draft} onChange={(e) => setDraft(e.target.value)} />
        </label>
        <Button type='submit' variant='primary' disabled={q.isFetching}>Consultar</Button>
      </form>
      {q.isError
        ? <p role='alert'>{message(q.error)} Vuelve a pulsar Consultar para actualizar el cruce.</p>
        : q.isPending
        ? <p role='status'>Comparando documentos…</p>
        : (
          <>
            <p role='status'>
              {q.data.total ? q.data.total + (q.data.total === 1 ? ' registro en el cruce' : ' registros en el cruce') : 'Sin registros para este filtro'}
              {q.data.total > 0 && ' · ' + q.data.uniqueUuids + (q.data.uniqueUuids === 1 ? ' UUID distinto' : ' UUID distintos')}
              {search && ' · Búsqueda «' + search + '»'}
            </p>
            <ul aria-label='Cruce documental' className='divide-y divide-slate-200'>
              {q.data.rows.map((row, i) => <HistoricalRecord key={row.id || row.uuid || i} row={row} />)}
            </ul>
            <Pager page={page} total={q.data.total} size={pageSize} change={setPage} />
          </>
        )}
    </SectionCard>
  );
}
