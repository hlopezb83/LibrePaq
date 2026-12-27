import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { cruceDeEstado } from '../../lib/cruce-entre-meses';
import { FolioEnLibros } from './FolioEnLibros';
import { currentDocument, parseBankTarget, validBankView, type BankTarget } from '../../lib/consulta-bancaria';
import { receivedStatements } from '../../lib/librecarga/recepcion-bancaria';
import { bankEligible } from '../../shared/bank-registry';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { SectionCard } from '../../components/ui';
import { BankStatementTable } from './BankStatementTable';
import { BankBookMovementsTable } from './BankBookMovementsTable';
import { useEvidenciaBancaria } from './useEvidenciaBancaria';
import { pendingBreakdown, verifiedMonth } from './evidenciaBancaria';
import { ConciliacionArithmeticCard } from './ConciliacionArithmeticCard';
import { formulaBanco } from './formulaBanco';

type Props = { activeMonth?: number; activeYear?: number; raw: string; company: string; actor?: string; allowed: boolean; accessError: boolean };

export function ConsultaEstado({ raw, company, actor, allowed, accessError, activeMonth, activeYear }: Props) {
  const target = parseBankTarget(raw, company);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-blue-50 px-4 py-2.5 text-xs text-blue-950">
      <strong>Consulta bancaria · Solo lectura</strong>
      <span className="mr-auto">{activeYear && activeMonth ? 'Periodo activo ' + periodLabel(activeYear, activeMonth) : ''}</span>
      {target && <Link to="/integraciones/librecarga"
        search={{ empresaBanco: target.company, mesBanco: target.year + '-' + String(target.month).padStart(2, '0'), acuse: target.id, cuentaOrigen: target.originBank }}
        className="font-semibold underline">Volver al acuse</Link>}
      <Link to="/fiscal-bancos" search={{ tab: 'CONCILIACION' }} className="font-semibold underline">
        Volver al periodo activo
      </Link>
    </div>
    {!target || accessError ? <Unavailable /> : !allowed || !actor ?
      <p role="status">Comprobando el acceso al estado bancario…</p> :
      <Review key={raw + actor} target={target} actor={actor} />}
  </div>;
}

function periodLabel(year: number, month: number) {
  if (month === 13) return 'ajuste ' + year;
  return new Date(year, month - 1, 1).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
}

function Unavailable() {
  return <p role="alert">No se pudo validar la empresa, el acceso, el auxiliar o la versión vigente.
    Vuelve a Integraciones → LibreCarga → Estados bancarios y abre el acuse actualizado.</p>;
}

// No se monta la pantalla de captura ni sus mutaciones en una consulta histórica.
function Review({ target, actor }: { target: BankTarget; actor: string }) {
  const [focused, focus] = useState(!!target.cruce);
  const [search, change] = useState('');
  const { company, year, month, account } = target;
  const scope = { company, year, month, account, actor };
  const q = useQuery({
    queryKey: ['bank-reconciliation', company, 'receipt', actor, target],
    retry: false, gcTime: 0,
    queryFn: async ({ signal }) => {
      const documents = await receivedStatements({ company, year, month, actor }, signal);
      const doc = currentDocument(target, documents);
      if (!doc) throw Error('Acuse desactualizado');
      const data = await apiClient.getBankReconciliation(company, account, year, month);
      signal.throwIfAborted();
      if (!validBankView(target, doc, data) || !bankEligible(data.account) ||
        (data.account.bankValidFrom && data.account.bankValidFrom > doc.to) ||
        (data.account.bankValidTo && data.account.bankValidTo < doc.from)) throw Error('Auxiliar no disponible');
      const match = await cruceDeEstado(target, doc, data, signal);
      return { data, doc, match, history: documents.flat().filter(item => item.accountId === account) };
    },
  });
  const view = q.isSuccess && !q.isFetching ? q.data : undefined;
  const verified = view && verifiedMonth(scope, view.data, view.history);
  const evidence = useEvidenciaBancaria(view?.data, scope, verified, actor);
  if (q.isError) return <Unavailable />;
  if (!view) return <p role="status">Verificando el acuse y el auxiliar del mes…</p>;
  const { data, doc } = view;
  const visible = focused ? view.match : data;
  const linked = focused && visible?.bookMovements[0];
  const source = focused && visible?.statementLines[0];
  const closing = data.summary.saldoBancoCierre;
  const { current, previous } = pendingBreakdown(data);
  return <>
    <SectionCard title={data.account.name + ' · ' + periodLabel(year, month)}
      className="px-4! py-3!" bodyClassName="mt-2!"
      subtitle={`Auxiliar ${doc.accountCode} · ${doc.count} movimientos del estado`}
      actions={doc.closing != null && <div className="text-sm text-slate-600">Saldo final{' '}
        <strong className="whitespace-nowrap text-base tabular-nums text-slate-950">{formatCurrency(doc.closing)} {doc.currency}</strong>
      </div>}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-slate-200 pt-2">
      <div className="text-sm text-slate-700">
        <strong className="block text-slate-900">Del mes · {current} {current === 1 ? 'pendiente' : 'pendientes'}</strong>
        <span>De meses anteriores · {previous}</span>
      </div>
      {focused ? <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
        {linked && source ? <div>
          <strong className="block">Mostrando el cruce seleccionado · <span className="whitespace-nowrap tabular-nums">{formatCurrency(source.cargoBanco || source.abonoBanco)} {doc.currency}</span></strong>
          {source.cargoBanco ? 'Retiro' : 'Depósito'} del {formatShortDate(source.fecha)} · Conciliado con{' '}
          <FolioEnLibros companyId={company} row={linked} /> del {formatShortDate(linked.fecha)}
          {(linked.polizaPeriodo !== month || linked.polizaEjercicio !== year) &&
            <p>La póliza se muestra como referencia. El saldo conserva el corte del estado.</p>}
        </div> : <span role="alert">No se pudo verificar la contrapartida. Revisa el estado completo y la póliza antes de conciliar.</span>}
        <button type="button" className="font-semibold text-blue-800 underline" onClick={() => focus(false)}>Ver todo el estado</button>
      </div> : <label className="grid min-w-0 flex-1 basis-64 gap-1 text-xs font-semibold text-slate-700 sm:max-w-md">
        <span className="visually-hidden">Buscar en el estado y en Libros</span>
        <input type="search" className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal placeholder:text-slate-500"
          value={search} onChange={e => change(e.target.value)} placeholder="Buscar en el estado y en Libros…" />
      </label>}
      </div>
      {(focused || search.trim()) && <p className="mt-2 text-xs text-slate-600">El filtro solo afecta las tablas. Los saldos y pendientes corresponden a toda la cuenta al cierre del mes.</p>}
    </SectionCard>
    {visible && <BankStatementTable key={String(focused)} receiptOnly={!focused} focusedMatch={focused} actor={actor} reconData={visible} evidence={evidence} isPeriodLocked={false} isReadOnlyClient
      searchQuery={search} onClearSearch={() => change('')} isCreatePolizaPending={false}
      isUnmatchPending={false} onUnmatchBankLine={() => undefined} />}
    {visible && doc.currency === 'MXN' && <BankBookMovementsTable reconData={visible} searchQuery={search}
      onClearSearch={() => change('')} isWriteLocked />}
    {doc.currency === 'MXN' && <ConciliacionArithmeticCard compact reconData={data} reconFormula={formulaBanco(data)}
      actor={actor} verified={verified} bankBalanceDraft={closing?.toFixed(2) ?? ''} hasCapturedBankBalance={closing != null}
      bankStatementFinalBalance={closing ?? 0} isLocked />}
  </>;
}
