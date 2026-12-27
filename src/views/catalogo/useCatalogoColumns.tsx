import { useMemo } from 'react';
import { StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { AccountWithBalance } from '../../shared/types';
import { CatalogoActionsCell } from './CatalogoActionsCell';
import { columnHelper, columnaCodigo, columnaNombre } from './columnaCodigo';
import { c132 } from '../../components/ui/cls';
export { catalogoTableFeatures } from './columnaCodigo';

export interface UseCatalogoColumnsProps {
  collapsedCodes: Record<string, boolean>;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  deletingAccountId?: string | null;
  copiedCode?: string | null;
  onToggleNodeCollapse: (code: string) => void;
  onSelectAccount: (id: string) => void;
  onOpenLedger: (id: string) => void;
  onCopyCode: (code: string) => void;
  onOpenCreateSubaccount: (acc: AccountWithBalance) => void;
  onOpenEditModal: (acc: AccountWithBalance) => void;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (id: string | null) => void;
  onConfirmDelete: (id: string) => void;
}

export function useCatalogoColumns({
  collapsedCodes,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  deletingAccountId = null,
  copiedCode = null,
  onToggleNodeCollapse,
  onSelectAccount,
  onOpenLedger,
  onCopyCode,
  onOpenCreateSubaccount,
  onOpenEditModal,
  confirmDeleteId,
  setConfirmDeleteId,
  onConfirmDelete
}: UseCatalogoColumnsProps) {
  return useMemo(
    () =>
      columnHelper.columns([
        columnaCodigo({ collapsedCodes, copiedCode, onToggleNodeCollapse, onSelectAccount, onOpenLedger, onCopyCode }),
        columnaNombre({ onSelectAccount, onOpenLedger }),
        columnHelper.accessor('satGroupCode', {
          header: 'SAT',
          cell: (info) => {
            const val = info.getValue()?.trim();
            if (!val) {
              return (
                <span title="Cuenta sin código agrupador SAT Anexo 24 asignado">
                  <StatusBadge tone="amber" shape="tag">
                    Sin SAT
                  </StatusBadge>
                </span>
              );
            }
            return (
              <StatusBadge tone="slate" shape="tag" className="font-semibold">
                SAT {val}
              </StatusBadge>
            );
          }
        }),
        columnHelper.accessor('type', {
          header: 'Rubro / Nat.',
          cell: (info) => {
            const row = info.row.original;
            return (
              <div className="flex items-center gap-1 whitespace-nowrap">
                {row.type === 'ORDEN' ? (
                  <StatusBadge tone="purple" shape="tag">
                    ORDEN
                  </StatusBadge>
                ) : (
                  <span className="text-[11px] font-semibold text-slate-700">{row.type}</span>
                )}
                <span
                  title={
                    row.nature === 'DEUDORA'
                      ? 'Naturaleza Deudora (D)'
                      : 'Naturaleza Acreedora (A)'
                  }
                >
                  <StatusBadge
                    tone={row.nature === 'DEUDORA' ? 'blue' : 'slate'}
                    shape="tag"
                    className="px-1!"
                  >
                    {row.nature === 'DEUDORA' ? 'D' : 'A'}
                  </StatusBadge>
                </span>
                {row.currency === 'USD' && (
                  <span title="Cuenta en Dólares (USD)">
                    <StatusBadge tone="emerald" shape="tag" className="px-1!">
                      USD
                    </StatusBadge>
                  </span>
                )}
              </div>
            );
          }
        }),
        columnHelper.accessor('initialBalanceComputed', {
          header: () => <div className={c132}>Saldo Inicial</div>,
          cell: (info) => (
            <div className="text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
              {formatCurrency(info.getValue())}
            </div>
          )
        }),
        columnHelper.accessor('finalBalance', {
          header: () => <div className="text-right whitespace-nowrap pr-3">Saldo Final</div>,
          cell: (info) => {
            const row = info.row.original;
            const isInverted = row.isAffectable && row.finalBalance < 0;
            return (
              <div className="text-right font-mono tabular-nums text-xs flex items-center justify-end gap-1 whitespace-nowrap pr-3">
                {isInverted && (
                  <span title="Alerta Contable: Saldo contrario a la naturaleza de la cuenta">
                    <StatusBadge tone="red" shape="tag" className="text-[11px]! uppercase tracking-wider">
                      Saldo Rojo
                    </StatusBadge>
                  </span>
                )}
                <span
                  className={`${
                    isInverted
                      ? 'font-bold text-red-700'
                      : row.level < 3
                      ? 'font-bold text-slate-900'
                      : 'font-semibold text-blue-900'
                  }`}
                >
                  {formatCurrency(info.getValue())}
                </span>
              </div>
            );
          }
        }),
        columnHelper.display({
          id: 'actions',
          header: () => <div className="text-right whitespace-nowrap min-w-[116px] pr-1">Auxiliar / Acciones</div>,
          cell: (info) => (
            <CatalogoActionsCell
              row={info.row.original}
              isPeriodLocked={isPeriodLocked}
              isReadOnlyClient={isReadOnlyClient}
              isDeleting={deletingAccountId === info.row.original.id}
              confirmDeleteId={confirmDeleteId}
              setConfirmDeleteId={setConfirmDeleteId}
              onOpenCreateSubaccount={onOpenCreateSubaccount}
              onOpenLedger={onOpenLedger}
              onOpenEditModal={onOpenEditModal}
              onConfirmDelete={onConfirmDelete}
            />
          )
        })
      ]),
    [
      collapsedCodes,
      isPeriodLocked,
      isReadOnlyClient,
      deletingAccountId,
      copiedCode,
      onToggleNodeCollapse,
      onSelectAccount,
      onOpenLedger,
      onCopyCode,
      onOpenCreateSubaccount,
      onOpenEditModal,
      confirmDeleteId,
      setConfirmDeleteId,
      onConfirmDelete
    ]
  );
}
