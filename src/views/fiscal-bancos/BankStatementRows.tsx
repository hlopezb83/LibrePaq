import type { possibleMatches } from './posiblesCruces';
import { DetalleMovimiento } from './DetalleMovimiento';
import { CheckCircle2, FileCheck2, Lock, Trash2, Unlink } from 'lucide-react';
import { Button, Checkbox, IconButton, InlineConfirm, StatusBadge } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { bankLineIsCovered, bankLinePendingAmounts } from '../../shared/engine/bank-reconciliation-validation.engine';
import type { BankReconciliationResponse } from '../../shared/types';
import type { BankStatementTableProps } from './BankStatementTable';

type BankStatementRowsProps = Pick<BankStatementTableProps,
  'evidence' | 'isCreatePolizaPending' | 'onCreatePolizaFromBank' | 'isUnmatchPending' |
  'onUnmatchBankLine' | 'onDeleteBankLine' | 'onDistributeUsd' | 'isDeletePending' | 'selectedLineId' |
  'selectedLineIds' | 'activeBankLineId'
> & {
  inspect?: (id: string) => void; current?: number;
  candidates?: ReturnType<typeof possibleMatches>;
  viewOnly?: boolean;
  toggleLine: ((lineId: string) => void) | undefined;
  isLocked: boolean;
  lockReason: string;
  visibleLines: BankReconciliationResponse['statementLines'];
  confirmUnmatchId: string | null;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (id: string | null) => void;
  setConfirmUnmatchId: (id: string | null) => void;
};
export function BankStatementRows({
  isCreatePolizaPending, onCreatePolizaFromBank, isUnmatchPending, onUnmatchBankLine,
  onDeleteBankLine, onDistributeUsd, isDeletePending, selectedLineId, selectedLineIds, activeBankLineId,
  toggleLine, isLocked, lockReason, visibleLines, confirmUnmatchId, confirmDeleteId,
  setConfirmDeleteId, setConfirmUnmatchId, evidence, viewOnly, candidates, inspect, current = 0
}: BankStatementRowsProps) {
  return (
    visibleLines.map((line) => {
      const possible = candidates?.get(line.id);
      const first = possible?.[0];
      const previous = !!inspect && line.ejercicio * 100 + line.periodo < current;
      const needsReview = previous || evidence?.failed || evidence?.entries.has(line.id);
      const isSelected = selectedLineIds ? selectedLineIds.has(line.id) : selectedLineId === line.id;
      const isRowMutating = activeBankLineId === line.id;
      const covered = bankLineIsCovered(line);
      const pending = bankLinePendingAmounts(line);
      const canSelect = !isLocked && !line.matchedMovementId && line.usdApplied === undefined && Boolean(toggleLine);
      return (
        <tr
          key={line.id}
          tabIndex={canSelect ? 0 : undefined}
          onClick={() => { if (canSelect && toggleLine) toggleLine(line.id); }}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && canSelect && toggleLine && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              toggleLine(line.id);
            }
          }}
          className={`erp-virtual-row focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 ${
            isSelected
              ? 'bg-blue-100/80 ring-1 ring-inset ring-blue-400 cursor-pointer'
              : covered
                ? 'hover:bg-blue-50/30'
                : canSelect
                  ? 'bg-amber-50/40 hover:bg-amber-50/70 cursor-pointer'
                  : 'bg-amber-50/40'
          }`}
        >
          {toggleLine && (
            <td className="py-2.5 px-2.5 text-center" onClick={(e) => e.stopPropagation()}>
              {!line.matchedMovementId && line.usdApplied === undefined && (
                <Checkbox
                  checked={isSelected}
                  disabled={isLocked}
                  onChange={() => !isLocked && toggleLine(line.id)}
                  label={
                    <span className="visually-hidden">Marcar {formatShortDate(line.fecha)} · {line.referencia || line.descripcion} ({formatCurrency(line.cargoBanco || line.abonoBanco)}) para cruce</span>
                  }
                  containerClassName="inline-flex! items-center! gap-0!"
                  className="mt-0! accent-blue-700"
                />
              )}
            </td>
          )}
          <td className="py-2.5 px-4 font-mono text-slate-600 w-[110px] whitespace-nowrap">
            {formatShortDate(line.fecha)}
            {isSelected && !viewOnly && <span className="visually-hidden"> (Partida seleccionada para cruce)</span>}
          </td>
          <td className="bank-concept py-2.5 px-3 text-slate-800 font-medium max-w-[280px] align-top">
            <div className="whitespace-normal wrap-anywhere" title={line.descripcion}>{line.descripcion}</div>
            {line.referencia && <p className="mt-0.5 text-xs text-slate-600 whitespace-normal wrap-anywhere">
              Ref. <span className="font-mono select-all">{line.referencia}</span>
            </p>}
            {possible && first && line.usdApplied === undefined && !(possible.length === 1 && evidence?.entries.get(line.id)?.some(e => e.poliza.id === first.polizaId)) && <div className="mt-1 text-blue-900 text-xs whitespace-normal wrap-anywhere">
              <strong>{possible.length === 1 ? 'Posible cruce · ' + first.polizaFolio : possible.length + ' posibles cruces'}</strong>
              {possible.length === 1 && <p>{first.concepto} · Ref. {first.referencia || '—'}</p>}
              {isSelected ? 'Revisa la contrapartida en Libros.' : 'Marca esta fila para revisar en Libros.'}
            </div>}
            {inspect && !covered && <button type="button" className="mt-1 block font-semibold text-blue-800 underline"
              aria-pressed={viewOnly ? isSelected : undefined} onClick={e => { e.stopPropagation(); inspect(line.id); }}>
              {viewOnly ? isSelected ? 'Quitar de revisión' : 'Añadir a revisión' : 'Revisar origen'}</button>}
            {evidence && <DetalleMovimiento id={line.id} evidence={evidence} compact />}
          </td>
          <td className="py-2.5 px-4 text-right font-mono text-slate-900 font-semibold w-[130px] whitespace-nowrap tabular-nums">
            {line.cargoBanco > 0 ? <><span className="xl:hidden">Retiro </span>{formatCurrency(line.cargoBanco)}</> : <span className="hidden xl:inline">—</span>}
          </td>
          <td className="py-2.5 px-4 text-right font-mono text-slate-900 font-semibold w-[130px] whitespace-nowrap tabular-nums">
            {line.abonoBanco > 0 ? <><span className="xl:hidden">Depósito </span>{formatCurrency(line.abonoBanco)}</> : <span className="hidden xl:inline">—</span>}
          </td>
          <td className="py-2.5 px-4 text-center w-[150px]">
            {covered ? (
              <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>
                {line.usdApplied === undefined ? `Conciliado (${line.matchedPolizaFolio || 'Póliza'})` : 'Conciliado en USD'}
              </StatusBadge>
            ) : line.usdApplied !== undefined ? (
              <StatusBadge tone="amber">Pendiente USD {formatCurrency(Math.max(pending.cargo, pending.abono))}</StatusBadge>
            ) : (
              <StatusBadge tone="amber">Sin Conciliar</StatusBadge>
            )}
          </td>
          {!viewOnly && <td
            className={`bank-actions py-2.5 px-4 text-right w-[210px] ${confirmDeleteId === line.id || confirmUnmatchId === line.id ? 'whitespace-normal' : 'whitespace-nowrap'}`}
            onClick={(e) => e.stopPropagation()}
          >
            {!line.matchedMovementId && onDistributeUsd ? (
              <Button size="sm" variant="secondary" disabled={isLocked && line.usdApplied === undefined}
                onClick={() => onDistributeUsd(line.id)}>
                {covered || isLocked ? 'Ver reparto USD' : line.usdApplied !== undefined ? 'Continuar reparto USD' : 'Repartir USD'}
              </Button>
            ) : line.usdApplied !== undefined ? (
              <span>Usa el acuse del reparto USD.</span>
            ) : !line.matchedMovementId ? (
              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                {possible && first && canSelect && !isSelected && <Button size="sm" variant="primary"
                  onClick={() => toggleLine?.(line.id)}>
                  Marcar para cruce</Button>}
                <details open={!previous && !first && !isSelected}>
                <summary className={previous || first || isSelected ? 'cursor-pointer rounded p-2 text-xs font-semibold text-slate-700' : 'hidden'}>Más acciones</summary>
                <div className="inline-flex flex-wrap items-center gap-1.5">
                {onCreatePolizaFromBank ? <Button
                  size="sm"
                  variant={isLocked || needsReview || first || isSelected ? 'secondary' : 'primary'}
                  disabled={isCreatePolizaPending || isLocked || evidence?.checking}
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
                  {isCreatePolizaPending && isRowMutating ? 'Creando…' : first || isSelected ? 'Crear otra póliza' : needsReview ? 'Revisar antes de crear' : 'Crear Póliza'}
                </Button> : <span>Revisar coincidencias</span>}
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
                      ariaLabel={`Eliminar movimiento bancario ${line.referencia || formatShortDate(line.fecha) + " " + line.descripcion}`}
                      className="text-slate-600 hover:text-red-700 hover:bg-red-50 border-slate-200 hover:border-red-200"
                      icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                    />
                  )
                )}
                </div></details>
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
          </td>}
        </tr>
      );
    })
  );
}
