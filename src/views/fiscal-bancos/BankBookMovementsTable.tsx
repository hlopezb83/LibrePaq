import { ReceiptText } from 'lucide-react';
import { ClearFiltersButton, EmptyState, SectionCard, TableShell } from '../../components/ui';
import { useListBlock, ListBlocks } from '../../components/ListBlocks';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { fromCents, sumCents } from '../../shared/accounting-engine';
import type { BankReconciliationResponse } from '../../shared/types';
import { matchesConciliacionQuery } from './useConciliacionFilters';
import { BankBookRows } from './BankBookRows';

export interface BankBookMovementsTableProps {
  lastMatch?: { book: BankReconciliationResponse['bookMovements'][number] };
  reconData: BankReconciliationResponse;
  showOnlyPending?: boolean;
  searchQuery?: string;
  onClearSearch?: () => void;
  highlightAmount?: number | null;
  selectedBankDirection?: 'DEPOSIT' | 'WITHDRAWAL' | null;
  isWriteLocked?: boolean;
  selectedBookMovementIds?: ReadonlySet<string>;
  onToggleBookMovement?: (movementId: string) => void;
  selectedBookMovementId?: string | null;
  onSelectBookMovement?: (movementId: string) => void;
}

export function BankBookMovementsTable({
  lastMatch,
  reconData,
  showOnlyPending = false,
  searchQuery = '',
  onClearSearch,
  highlightAmount = null,
  selectedBankDirection = null,
  isWriteLocked = false,
  selectedBookMovementIds,
  onToggleBookMovement,
  selectedBookMovementId = null,
  onSelectBookMovement
}: BankBookMovementsTableProps) {
  const toggleMov = onToggleBookMovement ?? onSelectBookMovement;
  const hasSearch = searchQuery.trim().length > 0;
  const cleared = lastMatch && !reconData.bookMovements.length;
  const visibleMovements = reconData.bookMovements.filter((bm) => {
    if (showOnlyPending && bm.isMatched) return false;
    return matchesConciliacionQuery(searchQuery, [
      bm.fecha, formatShortDate(bm.fecha), bm.polizaFolio,
      bm.referencia,
      bm.concepto,
      bm.cargoContable,
      bm.abonoContable
    ]);
  });
  const block = useListBlock(visibleMovements.length, JSON.stringify([reconData.account.id, reconData.ejercicio, reconData.periodo, searchQuery, showOnlyPending]));
  const totalCargos = fromCents(sumCents(visibleMovements.map((bm) => bm.cargoContable)));
  const totalAbonos = fromCents(sumCents(visibleMovements.map((bm) => bm.abonoContable)));

  return (
    <SectionCard
      as="div"
      title={`2. Movimientos Contables Registrados en Libros (${reconData.account.code})`}
      subtitle={isWriteLocked || cleared ? undefined
        : 'Marca las partidas que corresponden al movimiento del banco.'}
      actions={
        <span className="text-[11px] font-mono tabular-nums text-slate-600">
          {visibleMovements.length} de {reconData.bookMovements.length} partidas
        </span>
      }
      className="p-0! overflow-x-clip"
      headerClassName="p-4 border-b border-slate-200"
      bodyClassName="mt-0!"
    >
      <ListBlocks block={block} label="Partidas bancarias" />
      <TableShell
        tableClassName="bank-cards bank-matching"
        caption="Movimientos contables en libros de la cuenta bancaria"
        stickyHeader
        maxHeightClassName="max-h-[380px]"
        className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        <thead className="sticky top-0 z-10">
            <tr className="bg-slate-50 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wider text-slate-600">
              {toggleMov && (
                <th scope="col" className="py-2.5 px-2.5 w-10 text-center">
                  <span className="visually-hidden">Selección múltiple</span>
                </th>
              )}
              <th scope="col" className="py-2.5 px-4 w-[110px]">Fecha</th>
              <th scope="col" className="py-2.5 px-4 w-[130px]">Póliza Contable</th>
              <th scope="col" className="py-2.5 px-4 w-[130px]">Referencia</th>
              <th scope="col" className="py-2.5 px-4 min-w-[200px]">Concepto en Libros</th>
              <th scope="col" className="py-2.5 px-4 w-[130px] text-right">Cargo (Entrada)</th>
              <th scope="col" className="py-2.5 px-4 w-[130px] text-right">Abono (Salida)</th>
              <th scope="col" className="py-2.5 px-4 w-[170px] text-center">Estatus en Banco</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {visibleMovements.length === 0 ? (
              <tr>
                <td colSpan={toggleMov ? 8 : 7}>
                  <EmptyState
                    icon={<ReceiptText className="w-6 h-6" aria-hidden="true" />}
                    tone="blue"
                    title={
                      hasSearch && reconData.bookMovements.length > 0
                        ? `Sin movimientos en libros que coincidan con "${searchQuery.trim()}"`
                        : showOnlyPending && reconData.bookMovements.length > 0
                          ? 'Sin partidas contables pendientes en libros'
                          : cleared ? 'Sin partidas pendientes en esta vista' : 'Sin partidas en este periodo'
                    }
                    description={
                      hasSearch && reconData.bookMovements.length > 0
                        ? 'Ajusta el texto o monto de búsqueda para ver otras pólizas del periodo.'
                        : showOnlyPending && reconData.bookMovements.length > 0
                          ? 'Todas las partidas contables coinciden con movimientos bancarios.'
                          : cleared
                            ? `Cruce confirmado · ${lastMatch.book.polizaFolio} del ${formatShortDate(lastMatch.book.fecha)}`
                            : 'Verifica la cuenta y el periodo antes de registrar otra póliza.'
                    }
                    actions={
                      hasSearch && reconData.bookMovements.length > 0 && onClearSearch ? (
                        <ClearFiltersButton onClick={onClearSearch} label="Limpiar búsqueda" />
                      ) : undefined
                    }
                  />
                </td>
              </tr>
            ) : (
              <BankBookRows companyId={reconData.account.companyId}
                highlightAmount={highlightAmount} selectedBankDirection={selectedBankDirection}
                isWriteLocked={isWriteLocked} selectedBookMovementIds={selectedBookMovementIds}
                selectedBookMovementId={selectedBookMovementId} visibleMovements={visibleMovements.slice(block.start, block.end)} toggleMov={toggleMov}
              />
            )}
          </tbody>
          {visibleMovements.length > 0 && (
            <tfoot className="sticky bottom-0 z-10 bg-slate-100 [&_td]:bg-slate-100">
              <tr className="border-t-2 border-slate-300 font-mono text-xs font-bold text-slate-900">
                <td colSpan={toggleMov ? 5 : 4} className="py-2.5 px-4 font-sans text-right uppercase tracking-wider text-slate-700">
                  Totales Libros ({visibleMovements.length}):
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                  <span className="xl:hidden">Cargos </span>{formatCurrency(totalCargos)}
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                  <span className="xl:hidden">Abonos </span>{formatCurrency(totalAbonos)}
                </td>
                <td />
              </tr>
            </tfoot>
          )}
      </TableShell>
    </SectionCard>
  );
}
