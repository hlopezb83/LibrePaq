import { useState } from 'react';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { BankStatementLine } from '../../shared/types';
import { matchesConciliacionQuery } from './useConciliacionFilters';
import type { BankStatementTableProps } from './BankStatementTable';
import { RevisionOrigen } from './RevisionOrigen';
import { sourceGroup } from './consultaPorUuid';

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
    if (showOnlyPending && l.matchedMovementId) return false;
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
  const control = <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2 text-xs text-slate-700">
      {receiptOnly ? <div className="flex flex-wrap gap-3"><strong>Este estado ({monthCount})</strong><label className="flex items-center gap-2 font-medium">
        <input type="checkbox" checked={!month} onChange={e => choose(e.target.checked ? '' : current)} />
        Incluir anteriores ({data.statementLines.length - monthCount})
      </label></div> : months.length > 1 && <label className="flex flex-wrap items-center gap-2 font-medium">Mes del movimiento
        <select value={month} onChange={e => choose(e.target.value)} className="rounded-lg border bg-white p-1.5">
          <option value="">Todos los meses</option>
          {months.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>}
      <span>Busca por fecha o importe exacto (ej. =4.00). Los filtros no cambian la cédula.</span>
      {hidden > 0 && <strong role="status" className="text-amber-900">Selección fuera del filtro · {hidden}</strong>}
      {review && selected.length > 0 && <button type="button" className="font-semibold text-blue-800 underline"
        onClick={() => inspect('*')}>{selectedGroup && (selected.length + (selectedGroup.debit ? ' retiro' : ' depósito') + (selected.length > 1 ? 's' : '') +
          ' · ' + formatCurrency(selectedGroup.amount) + ' · ')}Buscar póliza existente</button>}
    </div>
    {review && rows.length > 0 && <RevisionOrigen key={JSON.stringify([review, rows.map(r => r.id)])}
      data={data} rows={rows} actor={review} close={() => inspect(undefined)} />}
  </>;
  const inspectRow = (id: string) => inspect(selectedLineIds?.has(id) ? '*' : id);
  return { visible, month, control, selectedLineIds, inspect: review && (!props.isReadOnlyClient || receiptOnly)
    ? receiptOnly ? selectForReview : inspectRow : undefined };
}
