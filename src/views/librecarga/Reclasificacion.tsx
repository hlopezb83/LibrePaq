import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { catalog } from '../../lib/librecarga/catalogos';
import { eligibleTargets } from '../../lib/librecarga/clasificacion';
import { pageSize } from '../../lib/librecarga/consultas';
import {
  postDecision, reclassReport, saveRule, type ChangeRule, type Decision, type ReclassQuery,
} from '../../lib/librecarga/reclasificacion';
import { input, message, months, Pager } from './comun';
import { ReglasClasificacion } from './ReglasClasificacion';
import { SeleccionAjustes } from './SeleccionAjustes';

type Action = { rule: ChangeRule } | Decision;
const filters = { all: 'Todas', pending: 'Sin ajuste', adjusted: 'Con ajuste', reversed: 'Revertidas' };

export function Reclasificacion({ company, year }: { company: string; year: number }) {
  const client = useQueryClient();
  const [month, setMonth] = useState(0);
  const [filter, setFilter] = useState<ReclassQuery['p_filter']>('all');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ['lc', company, 'reclassification', year, month, filter, page, search],
    queryFn: () => reclassReport({
      p_company: company, p_year: year, p_month: month, p_filter: filter, p_page: page, p_search: search,
    }),
    staleTime: 0, refetchOnWindowFocus: false,
  });
  const options = useQuery({
    queryKey: ['lc', company, 'catalog'], queryFn: () => catalog(company), refetchOnWindowFocus: false,
  });
  const write = useMutation({
    mutationFn: async (action: Action) => {
      if ('rule' in action) {
        const saved = await saveRule(company, action.rule);
        return 'Regla guardada · versión ' + saved.version;
      }
      const result = await postDecision(company, action);
      return Array.isArray(result) ? 'Ajustes registrados · ' + result.length : 'Reversión registrada · ' + result.journalId;
    },
    // Una interrupción puede ocultar un asiento ya registrado. Volver a consultar también en caso de error.
    onSettled: async (_result, _error, action) => {
      if (!('rule' in action)) invalidateAccountingQueries(client, company);
      await client.invalidateQueries({ queryKey: ['lc', company] });
    },
    retry: false,
  });
  const loading = query.isFetching || options.isFetching;
  const refresh = () => {
    void options.refetch();
    if (page === 0 && draft.trim() === search) void query.refetch();
    setPage(0);
    setSearch(draft.trim());
  };
  const data = query.data, choices = options.data;
  const last = data ? Math.max(0, Math.ceil(data.total / pageSize) - 1) : page;
  useEffect(() => { if (page > last) setPage(last); }, [page, last]);
  const targets = eligibleTargets(company, choices?.accounts ?? []);
  const version = [company, year, month, filter, page, search, query.dataUpdatedAt, options.dataUpdatedAt].join(':');
  return (
    <SectionCard title={'Reclasificación de gastos · ' + year}>
      <p className='text-xs text-slate-600'>
        Revisa cada partida de la cuenta 601-01-003. Los ajustes se registran en pólizas separadas
        y conservan el documento y los impuestos originales.
      </p>
      <fieldset className='min-w-0 space-y-4 pt-3 text-xs text-slate-700' disabled={write.isPending}>
        <form className='grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_2fr_auto]'
          onSubmit={e => { e.preventDefault(); refresh(); }}>
          <label className='font-medium text-slate-700'>Mes
            <select className={input + ' erp-select-standalone'} value={month} onChange={e => { setMonth(Number(e.target.value)); setPage(0); }}>
              {months.map((label, i) => <option value={i} key={label}>{label}</option>)}
            </select>
          </label>
          <label className='font-medium text-slate-700'>Partidas
            <select className={input + ' erp-select-standalone'} value={filter} onChange={e => {
              const value = e.target.value;
              if (Object.hasOwn(filters, value)) setFilter(value as ReclassQuery['p_filter']);
              setPage(0);
            }}>
              {Object.entries(filters).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className='font-medium text-slate-700'>Buscar póliza, UUID o proveedor
            <input className={input} type='search' maxLength={128} value={draft} onChange={e => setDraft(e.target.value)} />
          </label>
          <Button type='submit' disabled={loading}>Consultar</Button>
        </form>
        {write.isError && <p role='alert' className='text-red-700'>{message(write.error)}</p>}
        {write.isPending && <p role='status'>Verificando y registrando los cambios…</p>}
        {write.isSuccess && <p role='status' className='wrap-anywhere'>{write.data}</p>}
        {query.isError || options.isError
          ? <p role='alert'>{message(query.error || options.error)}</p>
          : !data || !choices
          ? <p role='status'>Consultando partidas y reglas…</p>
          : (
            <fieldset key={version} className='min-w-0 space-y-3' disabled={loading}>
              <ReglasClasificacion company={company} year={year} rules={data.rules} targets={targets}
                segments={choices.segments} save={rule => write.mutate({ rule })} />
              <p role='status'>
                {data.total ? data.total + (data.total === 1 ? ' partida' : ' partidas') : 'Sin partidas para este filtro'}
                {data.total > 0 && ' · ' + data.journals + (data.journals === 1 ? ' póliza' : ' pólizas')}
                {search && ' · Búsqueda «' + search + '»'}
              </p>
              <SeleccionAjustes company={company} rows={data.rows} rules={data.rules} targets={targets}
                accounts={choices.accounts} segments={choices.segments} approve={decision => write.mutate(decision)} />
              <Pager page={page} total={data.total} size={pageSize} change={setPage} />
            </fieldset>
          )}
      </fieldset>
    </SectionCard>
  );
}
