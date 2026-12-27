import { CheckCircle2 } from 'lucide-react';
import { FolioEnLibros } from './FolioEnLibros';
import { Checkbox, StatusBadge } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { BankReconciliationResponse } from '../../shared/types';
import type { BankBookMovementsTableProps } from './BankBookMovementsTable';

type BankBookRowsProps = Pick<BankBookMovementsTableProps,
  'highlightAmount' | 'selectedBankDirection' | 'isWriteLocked' | 'selectedBookMovementIds' |
  'selectedBookMovementId'
> & {
  companyId?: string;
  visibleMovements: BankReconciliationResponse['bookMovements'];
  toggleMov: ((movementId: string) => void) | undefined;
};

export function BankBookRows({
  highlightAmount, selectedBankDirection, isWriteLocked, selectedBookMovementIds,
  selectedBookMovementId, visibleMovements, toggleMov, companyId
}: BankBookRowsProps) {
  return (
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
          <td className="py-2.5 px-4 font-mono font-bold text-slate-800 w-[130px] whitespace-nowrap">
            <FolioEnLibros companyId={companyId} row={bm} />
          </td>
          <td className="py-2.5 px-4 font-mono text-slate-600 w-[130px] whitespace-nowrap">
            {bm.referencia && <span className="xl:hidden">Ref. </span>}{bm.referencia}
          </td>
          <td className="py-2.5 px-4 text-slate-800 bank-concept max-w-[280px] whitespace-normal wrap-anywhere" title={bm.concepto}>{bm.concepto}</td>
          <td className="py-2.5 px-4 text-right font-mono text-slate-900 font-semibold w-[130px] whitespace-nowrap tabular-nums">
            {bm.cargoContable > 0 ? <><span className="xl:hidden">Cargo </span>{formatCurrency(bm.cargoContable)}</> : <span className="hidden xl:inline">—</span>}
          </td>
          <td className="py-2.5 px-4 text-right font-mono text-slate-900 font-semibold w-[130px] whitespace-nowrap tabular-nums">
            {bm.abonoContable > 0 ? <><span className="xl:hidden">Abono </span>{formatCurrency(bm.abonoContable)}</> : <span className="hidden xl:inline">—</span>}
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
  );
}
