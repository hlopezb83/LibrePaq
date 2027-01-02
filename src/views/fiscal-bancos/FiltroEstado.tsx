import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { BankStatementLine } from '../../shared/types';
import { bankLineIsCovered } from '../../shared/engine/bank-reconciliation-validation.engine';
import { matchesConciliacionQuery } from './useConciliacionFilters';
import type { BankStatementTableProps } from './BankStatementTable';
import { RevisionOrigen } from './RevisionOrigen';
import { sourceGroup } from './consultaPorUuid';
import { c0, c147 } from '../../components/ui/cls';

const period = (line: BankStatementLine) => line.fecha.slice(0, 7);

export function useFiltroEstado(props: BankStatementTableProps) {
  const { reconData: data, evidence, showOnlyPending, searchQuery = '', receiptOnly } = props;
  const current = data.ejercicio + '-' + String(data.periodo).padStart(2, '0');
  const [month, choose] = useState(receiptOnly ? current : '');
  const [rowId, inspect] = useState<string>();
  const [local, selectLocal] = useState<ReadonlySet<string>>(new Set());
  const selectedLineIds = receiptOnly ? local : props.selectedLineIds;
  function selectForReview(id: string) {
    inspect(undefined);
    selectLocal(before => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const selected = data.statementLines.filter(row => selectedLineIds?.has(row.id));
  const visible = data.statementLines.filter(l => {
    if (month && period(l) !== month) return false;
    if (showOnlyPending && bankLineIsCovered(l)) return false;
    return matchesConciliacionQuery(searchQuery, [
      l.fecha, formatShortDate(l.fecha), l.referencia, l.descripcion, l.matchedPolizaFolio,
      ...(evidence?.entries.get(l.id) ?? []).flatMap(e => [e.name, e.beneficiary, e.folio, e.poliza.tipo + '-' + e.poliza.folio]),
      l.cargoBanco, l.abonoBanco
    ]);
  });
  const hidden = selected.length - visible.filter(l => selectedLineIds?.has(l.id)).length;
  const months = [...new Set(data.statementLines.map(period))].sort().reverse();
  const selectedGroup = sourceGroup(data, selected);
  const rows = rowId === '*' ? selected : data.statementLines.filter(row => row.id === rowId);
  const scope = evidence?.scope;
  const review = scope?.company === data.account.companyId && scope.account === data.account.id &&
    scope.year === data.ejercicio && scope.month === data.periodo && data.account.currency === 'MXN' ? props.actor : undefined;
  const monthCount = data.statementLines.filter(row => period(row) === current).length;
  const control = props.focusedMatch ? null : <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 px-4 py-2 text-xs text-slate-700">
      {receiptOnly ? <div className={c147}><strong>Este estado ({monthCount})</strong><label className="flex items-center gap-2 font-medium">
        <input type="checkbox" className="h-4 w-4 rounded border-slate-300 accent-blue-700" checked={!month} onChange={e => choose(e.target.checked ? '' : current)} />
        Incluir anteriores ({data.statementLines.length - monthCount})
      </label></div> : months.length > 1 && <label className="flex flex-wrap items-center gap-2 font-medium">Mes del movimiento
        <select value={month} onChange={e => choose(e.target.value)} className="erp-select-standalone rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900">
          <option value="">Todos los meses</option>
          {months.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>}
      <span className="text-slate-600">Busca por fecha (31/08/2026), concepto o importe exacto (=4.00). Los filtros no cambian la cédula.</span>
      {hidden > 0 && (!review || rowId === '*') && <strong role="status" className="text-amber-900">Selección fuera del filtro · {hidden}</strong>}
    </div>
    {review && rows.length > 0 && <RevisionOrigen key={JSON.stringify([review, rows.map(r => r.id)])}
      data={data} rows={rows} actor={review} close={() => inspect(undefined)} />}
  </>;
  const inspectRow = (id: string) => inspect(selectedLineIds?.has(id) ? '*' : id);
  const selection = review && selected.length > 0 && rowId !== '*' &&
    <Seleccion group={selectedGroup} hidden={hidden} onReview={() => inspect('*')} />;
  return { visible, month, control, selection, selectedLineIds, inspect: review && (!props.isReadOnlyClient || receiptOnly)
    ? receiptOnly ? selectForReview : inspectRow : undefined };
}

function Seleccion({ group, hidden, onReview }: {
  group: ReturnType<typeof sourceGroup>; hidden: number; onReview: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const header = document.getElementById('workspace-sticky-header');
    const node = bar.current;
    if (!header || !node) return;
    const align = () => { node.style.top = header.offsetHeight + 'px'; };
    align();
    const observer = new window.ResizeObserver(align);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return <div ref={bar} className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-y border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
    <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {group ? <>
        <span>{group.rows.length} {group.debit ? 'retiro' : 'depósito'}{group.rows.length > 1 ? 's' : ''}</span>
        <strong className={c0}>{formatCurrency(group.amount)} MXN</strong>
      </> : <span>Elige solo retiros o solo depósitos pendientes de la misma cuenta y mes.</span>}
      {hidden > 0 && <strong className="text-xs text-amber-900">Selección fuera del filtro · {hidden}</strong>}
    </div>
    {group && <Button size="sm" variant="primary" type="button" onClick={onReview}>Buscar póliza</Button>}
  </div>;
}
