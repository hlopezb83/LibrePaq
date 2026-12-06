import { CheckCircle2, ReceiptText } from 'lucide-react';
import { Checkbox, ClearFiltersButton, EmptyState, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { fromCents, sumCents } from '../../shared/accounting-engine';
import type { BankReconciliationResponse } from '../../shared/types';
import { matchesConciliacionQuery } from './useConciliacionFilters';

interface BankBookMovementsTableProps {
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
  const visibleMovements = reconData.bookMovements.filter((bm) => {
    if (showOnlyPending && bm.isMatched) return false;
    return matchesConciliacionQuery(searchQuery, [
      bm.polizaFolio,
      bm.referencia,
      bm.concepto,
      bm.cargoContable,
      bm.abonoContable
    ]);
  });
  const totalCargos = fromCents(sumCents(visibleMovements.map((bm) => bm.cargoContable)));
  const totalAbonos = fromCents(sumCents(visibleMovements.map((bm) => bm.abonoContable)));

  return (
    <SectionCard
      as="div"
      title={`2. Movimientos Contables Registrados en Libros (${reconData.account.code})`}
      subtitle="Marca una partida para cruce 1:1 o varias partidas con casilla para cruce manual N:1 o N:M sin tope"
      actions={
        <span className="text-[11px] font-mono tabular-nums text-slate-600">
          {visibleMovements.length} de {reconData.bookMovements.length} partidas
        </span>
      }
      className="p-0! overflow-x-clip"
      headerClassName="p-4 border-b border-slate-200"
      bodyClassName="mt-0!"
    >
      <TableShell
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
                          : 'No se encontraron pólizas en esta cuenta bancaria'
                    }
                    description={
                      hasSearch && reconData.bookMovements.length > 0
                        ? 'Ajusta el texto o monto de búsqueda para ver otras pólizas del periodo.'
                        : showOnlyPending && reconData.bookMovements.length > 0
                          ? 'Todas las partidas contables coinciden con movimientos bancarios.'
                          : 'Las pólizas registradas con afectación a esta cuenta contable aparecerán aquí automáticamente.'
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
              visibleMovements.map((bm) => {
                const amount = bm.cargoContable > 0 ? bm.cargoContable : bm.abonoContable;
                const isSelected = selectedBookMovementIds
                  ? selectedBookMovementIds.has(bm.movementId)
                  : selectedBookMovementId === bm.movementId;
                const matchesDirection =
                  selectedBankDirection === 'DEPOSIT'
                    ? bm.cargoContable > 0 && bm.abonoContable === 0
                    : selectedBankDirection === 'WITHDRAWAL'
                      ? bm.abonoContable > 0 && bm.cargoContable === 0
                      : true;
                const isCandidateMatch =
                  highlightAmount != null && !bm.isMatched && matchesDirection && Math.abs(amount - highlightAmount) < 0.01;
                const canSelect = !isWriteLocked && !bm.isMatched && Boolean(toggleMov);
                return (
                  <tr
                    key={bm.movementId}
                    tabIndex={canSelect ? 0 : undefined}
                    onClick={() => {
                      if (canSelect && toggleMov) toggleMov(bm.movementId);
                    }}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && canSelect && toggleMov && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        toggleMov(bm.movementId);
                      }
                    }}
                    className={`erp-virtual-row focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 ${
                      isSelected
                        ? 'bg-emerald-100/80 ring-1 ring-inset ring-emerald-500 cursor-pointer'
                        : isCandidateMatch
                          ? 'bg-blue-50 ring-1 ring-inset ring-blue-300 cursor-pointer'
                          : canSelect
                            ? 'hover:bg-blue-50/40 cursor-pointer'
                            : 'hover:bg-blue-50/30'
                    }`}
                  >
                    {toggleMov && (
                      <td className="py-2.5 px-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                        {!bm.isMatched && (
                          <Checkbox
                            checked={isSelected}
                            disabled={isWriteLocked}
                            onChange={() => !isWriteLocked && toggleMov(bm.movementId)}
                            label={
                              <span className="visually-hidden">
                                Marcar {bm.polizaFolio} ({formatCurrency(amount)}) para cruce
                              </span>
                            }
                            containerClassName="inline-flex! items-center! gap-0!"
                            className="mt-0! accent-emerald-700"
                          />
                        )}
                      </td>
                    )}
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 w-[110px] whitespace-nowrap">
                      {formatShortDate(bm.fecha)}
                      {isSelected && <span className="visually-hidden"> (Partida seleccionada para cruce)</span>}
                      {!isSelected && isCandidateMatch && <span className="visually-hidden"> (Posible cruce con banco)</span>}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-bold text-blue-800 w-[130px] whitespace-nowrap">
                      {bm.polizaFolio}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 w-[130px] whitespace-nowrap">
                      {bm.referencia}
                    </td>
                    <td className="py-2.5 px-4 text-slate-800 max-w-[280px] truncate" title={bm.concepto}>{bm.concepto}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-900 font-semibold w-[130px] whitespace-nowrap tabular-nums">
                      {bm.cargoContable > 0 ? formatCurrency(bm.cargoContable) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-900 font-semibold w-[130px] whitespace-nowrap tabular-nums">
                      {bm.abonoContable > 0 ? formatCurrency(bm.abonoContable) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-center w-[170px] whitespace-nowrap">
                      {bm.isMatched ? (
                        <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
                          Cruzado con Banco
                        </StatusBadge>
                      ) : isCandidateMatch ? (
                        <StatusBadge tone="blue">Posible cruce</StatusBadge>
                      ) : (
                        <StatusBadge tone="slate">En Tránsito</StatusBadge>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {visibleMovements.length > 0 && (
            <tfoot className="sticky bottom-0 z-10 bg-slate-100 [&_td]:bg-slate-100">
              <tr className="border-t-2 border-slate-300 font-mono text-xs font-bold text-slate-900">
                <td colSpan={toggleMov ? 5 : 4} className="py-2.5 px-4 font-sans text-right uppercase tracking-wider text-slate-700">
                  Totales Libros ({visibleMovements.length}):
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                  {formatCurrency(totalCargos)}
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                  {formatCurrency(totalAbonos)}
                </td>
                <td />
              </tr>
            </tfoot>
          )}
      </TableShell>
    </SectionCard>
  );
}
