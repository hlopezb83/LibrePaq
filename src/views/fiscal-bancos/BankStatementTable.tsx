import type { BankEvidence } from './evidenciaBancaria';
import { useState } from 'react';
import { SectionCard, TableShell } from '../../components/ui';
import { useListBlock, ListBlocks } from '../../components/ListBlocks';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, sumCents } from '../../shared/accounting-engine';
import type { BankReconciliationResponse } from '../../shared/types';
import { matchesConciliacionQuery } from './useConciliacionFilters';
import { BankStatementEmptyRow } from './BankStatementEmptyRow';
import { possibleMatches } from './posiblesCruces';
import { BankStatementRows } from './BankStatementRows';

export interface BankStatementTableProps {
  reconData: BankReconciliationResponse;
  evidence?: BankEvidence;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  isCreatePolizaPending: boolean;
  onCreatePolizaFromBank?: (lineId: string) => void;
  isUnmatchPending: boolean;
  onUnmatchBankLine: (lineId: string, options?: { onSettled?: () => void }) => void;
  onDeleteBankLine?: (lineId: string, options?: { onSettled?: () => void }) => void;
  isDeletePending?: boolean;
  showOnlyPending?: boolean;
  searchQuery?: string;
  onClearSearch?: () => void;
  selectedLineId?: string | null;
  onSelectLine?: (lineId: string) => void;
  selectedLineIds?: ReadonlySet<string>;
  onToggleLine?: (lineId: string) => void;
  activeBankLineId?: string | null;
  onTriggerCsvImport?: () => void;
  onOpenPdfImport?: () => void;
  onOpenAddLine?: () => void;
  onClearPendingFilter?: () => void;
}

export function BankStatementTable({
  reconData,
  evidence,
  isPeriodLocked,
  isReadOnlyClient = false,
  isCreatePolizaPending,
  onCreatePolizaFromBank,
  isUnmatchPending,
  onUnmatchBankLine,
  onDeleteBankLine,
  isDeletePending = false,
  showOnlyPending = false,
  searchQuery = '',
  onClearSearch,
  selectedLineId = null,
  onSelectLine,
  selectedLineIds,
  onToggleLine,
  activeBankLineId = null,
  onTriggerCsvImport,
  onOpenPdfImport,
  onOpenAddLine,
  onClearPendingFilter
}: BankStatementTableProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmUnmatchId, setConfirmUnmatchId] = useState<string | null>(null);
  const toggleLine = onToggleLine ?? onSelectLine;
  const isLocked = isPeriodLocked || isReadOnlyClient;
  const lockReason = isReadOnlyClient ? 'Modo solo lectura' : 'Periodo bloqueado ante el SAT';
  const hasSearch = searchQuery.trim().length > 0;
  const candidates = toggleLine && onCreatePolizaFromBank && !isLocked ? possibleMatches(reconData) : undefined;
  const visibleLines = reconData.statementLines.filter((l) => {
    if (showOnlyPending && l.matchedMovementId) return false;
    return matchesConciliacionQuery(searchQuery, [
      l.referencia,
      l.descripcion,
      l.matchedPolizaFolio,
      ...(evidence?.entries.get(l.id) ?? []).flatMap(e => [e.name, e.beneficiary, e.folio, e.poliza.tipo + '-' + e.poliza.folio]),
      l.cargoBanco,
      l.abonoBanco
    ]);
  });
  const block = useListBlock(visibleLines.length, JSON.stringify([reconData.account.id, reconData.ejercicio, reconData.periodo, searchQuery, showOnlyPending]));
  const totalCargos = fromCents(sumCents(visibleLines.map((l) => l.cargoBanco)));
  const totalAbonos = fromCents(sumCents(visibleLines.map((l) => l.abonoBanco)));

  return (
    <SectionCard
      as="div"
      title={`1. Estado de Cuenta Bancario (${reconData.account.name})`}
      subtitle={isReadOnlyClient ? undefined : onCreatePolizaFromBank ? 'Marca una o varias partidas pendientes para cruce manual 1:1, N:1 o N:M con Libros Contables' : 'Importes originales en USD. Consulta las pólizas en Libro Mayor.'}
      actions={
        <span className="text-[11px] font-mono tabular-nums text-slate-600">
          {visibleLines.length} de {reconData.statementLines.length} movimientos
        </span>
      }
      className="p-0! overflow-x-clip"
      headerClassName="p-4 border-b border-slate-200"
      bodyClassName="mt-0!"
    >
      {evidence?.checking && <p role="status" className="p-3 text-sm">Buscando pólizas de facturas del mes…</p>}
      {evidence?.failed && <p role="alert" className="bg-amber-50 p-3 text-sm">No se pudieron comprobar las pólizas del mes. Revisa la Bóveda antes de crear una nueva.</p>}
      {evidence && evidence.entries.size > 0 && <p className="border-b bg-blue-50 px-4 py-2 text-xs text-blue-900">
        Las sugerencias coinciden en fecha e importe. Verifica el beneficiario en el PDF antes de conciliar.
      </p>}
      <ListBlocks block={block} label="Movimientos bancarios" />
      <TableShell
        tableClassName="bank-cards"
        caption="Movimientos del estado de cuenta bancario"
        stickyHeader
        className="max-h-[380px] overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        <thead className="sticky top-0 z-10">
            <tr className="bg-slate-50 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wider text-slate-600">
              {toggleLine && (
                <th scope="col" className="py-2.5 px-2.5 w-10 text-center">
                  <span className="visually-hidden">Selección múltiple</span>
                </th>
              )}
              <th scope="col" className="py-2.5 px-4 w-[110px]">Fecha</th>
              <th scope="col" className="py-2.5 px-4 w-[130px]">Referencia</th>
              <th scope="col" className="py-2.5 px-4 min-w-[200px]">Descripción en Estado de Cuenta</th>
              <th scope="col" className="py-2.5 px-4 w-[130px] text-right">Retiro (Cargo)</th>
              <th scope="col" className="py-2.5 px-4 w-[130px] text-right">Depósito (Abono)</th>
              <th scope="col" className="py-2.5 px-4 w-[150px] text-center">Estado Conciliación</th>
              {!isReadOnlyClient && <th scope="col" className="py-2.5 px-4 w-[210px] text-right">Acción Contable</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {visibleLines.length === 0 ? (
              <BankStatementEmptyRow viewOnly={isReadOnlyClient}
                reconData={reconData} showOnlyPending={showOnlyPending} onClearSearch={onClearSearch}
                onTriggerCsvImport={onTriggerCsvImport} onOpenPdfImport={onOpenPdfImport} onOpenAddLine={onOpenAddLine}
                onClearPendingFilter={onClearPendingFilter} toggleLine={toggleLine} hasSearch={hasSearch}
                isLocked={isLocked} searchQuery={searchQuery}
              />
            ) : (
              <BankStatementRows candidates={candidates} evidence={evidence} viewOnly={isReadOnlyClient}
                isCreatePolizaPending={isCreatePolizaPending} onCreatePolizaFromBank={onCreatePolizaFromBank}
                isUnmatchPending={isUnmatchPending} onUnmatchBankLine={onUnmatchBankLine}
                onDeleteBankLine={onDeleteBankLine} isDeletePending={isDeletePending} selectedLineId={selectedLineId}
                selectedLineIds={selectedLineIds} activeBankLineId={activeBankLineId} toggleLine={toggleLine}
                isLocked={isLocked} lockReason={lockReason} visibleLines={visibleLines.slice(block.start, block.end)}
                confirmUnmatchId={confirmUnmatchId} confirmDeleteId={confirmDeleteId}
                setConfirmDeleteId={setConfirmDeleteId} setConfirmUnmatchId={setConfirmUnmatchId}
              />
            )}
          </tbody>
          {visibleLines.length > 0 && (
            <tfoot className="sticky bottom-0 z-10 bg-slate-100 [&_td]:bg-slate-100">
              <tr className="border-t-2 border-slate-300 font-mono text-xs font-bold text-slate-900">
                <td colSpan={toggleLine ? 4 : 3} className="py-2.5 px-4 font-sans text-right uppercase tracking-wider text-slate-700">
                  Totales Banco ({visibleLines.length}):
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                  <span className="md:hidden">Retiros </span>{formatCurrency(totalCargos)}
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                  <span className="md:hidden">Depósitos </span>{formatCurrency(totalAbonos)}
                </td>
                <td colSpan={isReadOnlyClient ? 1 : 2} />
              </tr>
            </tfoot>
          )}
        </TableShell>
      </SectionCard>
  );
}
