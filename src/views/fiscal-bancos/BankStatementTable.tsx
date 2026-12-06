import { useState } from 'react';
import { CheckCircle2, FileCheck2, Landmark, Lock, Plus, Trash2, Unlink, UploadCloud } from 'lucide-react';
import { Button, Checkbox, ClearFiltersButton, EmptyState, IconButton, InlineConfirm, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { fromCents, sumCents } from '../../shared/accounting-engine';
import type { BankReconciliationResponse } from '../../shared/types';
import { matchesConciliacionQuery } from './useConciliacionFilters';

interface BankStatementTableProps {
  reconData: BankReconciliationResponse;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  isCreatePolizaPending: boolean;
  onCreatePolizaFromBank: (lineId: string) => void;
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
  const visibleLines = reconData.statementLines.filter((l) => {
    if (showOnlyPending && l.matchedMovementId) return false;
    return matchesConciliacionQuery(searchQuery, [
      l.referencia,
      l.descripcion,
      l.matchedPolizaFolio,
      l.cargoBanco,
      l.abonoBanco
    ]);
  });
  const totalCargos = fromCents(sumCents(visibleLines.map((l) => l.cargoBanco)));
  const totalAbonos = fromCents(sumCents(visibleLines.map((l) => l.abonoBanco)));

  return (
    <SectionCard
      as="div"
      title={`1. Estado de Cuenta Bancario (${reconData.account.name})`}
      subtitle="Marca una o varias partidas pendientes para cruce manual 1:1, N:1 o N:M con Libros Contables"
      actions={
        <span className="text-[11px] font-mono tabular-nums text-slate-600">
          {visibleLines.length} de {reconData.statementLines.length} movimientos
        </span>
      }
      className="p-0! overflow-x-clip"
      headerClassName="p-4 border-b border-slate-200"
      bodyClassName="mt-0!"
    >
      <TableShell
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
              <th scope="col" className="py-2.5 px-4 w-[210px] text-right">Acción Contable</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {visibleLines.length === 0 ? (
              <tr>
                <td colSpan={toggleLine ? 8 : 7}>
                  <EmptyState
                    icon={<Landmark className="w-6 h-6" aria-hidden="true" />}
                    tone="blue"
                    title={
                      hasSearch && reconData.statementLines.length > 0
                        ? `Sin movimientos bancarios que coincidan con "${searchQuery.trim()}"`
                        : showOnlyPending && reconData.statementLines.length > 0
                          ? 'Sin partidas bancarias pendientes por conciliar'
                          : 'No hay extractos bancarios registrados para esta cuenta'
                    }
                    description={
                      hasSearch && reconData.statementLines.length > 0
                        ? 'Ajusta el texto o monto de búsqueda para ver otras partidas del estado de cuenta.'
                        : showOnlyPending && reconData.statementLines.length > 0
                          ? 'Todos los movimientos del estado de cuenta ya están cruzados.'
                          : 'Importa un CSV o registra un movimiento manual para iniciar la conciliación.'
                    }
                    actions={
                      <>
                        {hasSearch && reconData.statementLines.length > 0 && onClearSearch && (
                          <ClearFiltersButton onClick={onClearSearch} label="Limpiar búsqueda" />
                        )}
                        {!hasSearch && showOnlyPending && reconData.statementLines.length > 0 && onClearPendingFilter && (
                          <ClearFiltersButton onClick={onClearPendingFilter} label="Ver todos los movimientos" />
                        )}
                        {!isLocked && !showOnlyPending && !hasSearch && onTriggerCsvImport && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={onTriggerCsvImport}
                            leftIcon={<UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />}
                          >
                            Importar CSV Banco
                          </Button>
                        )}
                        {!isLocked && !showOnlyPending && onOpenPdfImport && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={onOpenPdfImport}
                            leftIcon={<FileCheck2 className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />}
                          >
                            Importar PDF Bancario
                          </Button>
                        )}
                        {!isLocked && !showOnlyPending && onOpenAddLine && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={onOpenAddLine}
                            leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                          >
                            Agregar Línea Manual
                          </Button>
                        )}
                      </>
                    }
                  />
                </td>
              </tr>
            ) : (
              visibleLines.map((line) => {
                const isSelected = selectedLineIds ? selectedLineIds.has(line.id) : selectedLineId === line.id;
                const isRowMutating = activeBankLineId === line.id;
                const canSelect = !isLocked && !line.matchedMovementId && Boolean(toggleLine);
                return (
                  <tr
                    key={line.id}
                    tabIndex={canSelect ? 0 : undefined}
                    onClick={() => {
                      if (canSelect && toggleLine) toggleLine(line.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && canSelect && toggleLine && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        toggleLine(line.id);
                      }
                    }}
                    className={`erp-virtual-row focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 ${
                      isSelected
                        ? 'bg-blue-100/80 ring-1 ring-inset ring-blue-400 cursor-pointer'
                        : line.matchedMovementId
                          ? 'hover:bg-blue-50/30'
                          : canSelect
                            ? 'bg-amber-50/40 hover:bg-amber-50/70 cursor-pointer'
                            : 'bg-amber-50/40'
                    }`}
                  >
                    {toggleLine && (
                      <td className="py-2.5 px-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                        {!line.matchedMovementId && (
                          <Checkbox
                            checked={isSelected}
                            disabled={isLocked}
                            onChange={() => !isLocked && toggleLine(line.id)}
                            label={
                              <span className="visually-hidden">
                                Marcar {line.referencia} ({formatCurrency(line.cargoBanco || line.abonoBanco)}) para cruce
                              </span>
                            }
                            containerClassName="inline-flex! items-center! gap-0!"
                            className="mt-0! accent-blue-700"
                          />
                        )}
                      </td>
                    )}
                    <td className="py-2.5 px-4 font-mono text-slate-600 w-[110px] whitespace-nowrap">
                      {formatShortDate(line.fecha)}
                      {isSelected && <span className="visually-hidden"> (Partida seleccionada para cruce)</span>}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-bold text-slate-900 w-[130px] whitespace-nowrap">
                      {line.referencia}
                    </td>
                    <td className="py-2.5 px-4 text-slate-800 font-medium max-w-[280px] truncate" title={line.descripcion}>
                      {line.descripcion}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-900 font-semibold w-[130px] whitespace-nowrap tabular-nums">
                      {line.cargoBanco > 0 ? formatCurrency(line.cargoBanco) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-900 font-semibold w-[130px] whitespace-nowrap tabular-nums">
                      {line.abonoBanco > 0 ? formatCurrency(line.abonoBanco) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-center w-[150px]">
                      {line.matchedMovementId ? (
                        <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>
                          Conciliado ({line.matchedPolizaFolio || 'Póliza'})
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="amber">Sin Conciliar</StatusBadge>
                      )}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right w-[210px] ${confirmDeleteId === line.id || confirmUnmatchId === line.id ? 'whitespace-normal' : 'whitespace-nowrap'}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {!line.matchedMovementId ? (
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant={isLocked ? 'secondary' : 'primary'}
                            disabled={isCreatePolizaPending || isLocked}
                            aria-busy={isCreatePolizaPending && isRowMutating}
                            onClick={() => onCreatePolizaFromBank(line.id)}
                            title={
                              isLocked
                                ? `${lockReason}. No es posible generar pólizas.`
                                : 'Elegir contracuenta, IVA y generar póliza'
                            }
                            leftIcon={
                              isLocked
                                ? <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                : <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                            }
                          >
                            {isCreatePolizaPending && isRowMutating ? 'Creando…' : 'Crear Póliza'}
                          </Button>
                          {onDeleteBankLine && (
                            confirmDeleteId === line.id ? (
                              <InlineConfirm
                                ariaLabel={`Confirmar eliminación de ${line.referencia}`}
                                busy={isDeletePending || isLocked}
                                confirmLabel="Confirmar"
                                cancelLabel="Cancelar"
                                onCancel={() => setConfirmDeleteId(null)}
                                onConfirm={() => {
                                  onDeleteBankLine(line.id, { onSettled: () => setConfirmDeleteId(null) });
                                }}
                              />
                            ) : (
                              <IconButton
                                size="sm"
                                variant="secondary"
                                disabled={isDeletePending || isLocked}
                                onClick={() => setConfirmDeleteId(line.id)}
                                title={isLocked ? lockReason : 'Eliminar línea bancaria mal importada'}
                                ariaLabel={`Eliminar movimiento bancario ${line.referencia}`}
                                className="text-slate-600 hover:text-red-700 hover:bg-red-50 border-slate-200 hover:border-red-200"
                                icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                              />
                            )
                          )}
                        </div>
                      ) : confirmUnmatchId === line.id ? (
                        <InlineConfirm
                          ariaLabel={`Confirmar desconciliación de ${line.referencia}`}
                          busy={isUnmatchPending || isLocked}
                          confirmLabel="Confirmar"
                          cancelLabel="Cancelar"
                          onCancel={() => setConfirmUnmatchId(null)}
                          onConfirm={() => {
                            onUnmatchBankLine(line.id, { onSettled: () => setConfirmUnmatchId(null) });
                          }}
                        />
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={isUnmatchPending || isLocked}
                          aria-busy={isUnmatchPending && isRowMutating}
                          onClick={() => setConfirmUnmatchId(line.id)}
                          title={isLocked ? lockReason : 'Desvincular esta línea bancaria para volver a conciliar'}
                          leftIcon={<Unlink className="w-3.5 h-3.5" aria-hidden="true" />}
                          className={!isLocked ? 'hover:bg-red-50 hover:text-red-800 hover:border-red-200' : ''}
                        >
                          {isUnmatchPending && isRowMutating ? 'Desvinculando...' : 'Desconciliar'}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {visibleLines.length > 0 && (
            <tfoot className="sticky bottom-0 z-10 bg-slate-100 [&_td]:bg-slate-100">
              <tr className="border-t-2 border-slate-300 font-mono text-xs font-bold text-slate-900">
                <td colSpan={toggleLine ? 4 : 3} className="py-2.5 px-4 font-sans text-right uppercase tracking-wider text-slate-700">
                  Totales Banco ({visibleLines.length}):
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                  {formatCurrency(totalCargos)}
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap tabular-nums">
                  {formatCurrency(totalAbonos)}
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </TableShell>
      </SectionCard>
  );
}
