import { BookOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button, IconButton, InlineConfirm } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { toCents } from '../../shared/accounting-engine';
import type { AccountWithBalance } from '../../shared/types';

interface CatalogoActionsCellProps {
  row: AccountWithBalance;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  isReadOnlySupportMode?: boolean;
  canManageFiscalConfig?: boolean;
  isDeleting?: boolean;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (id: string | null) => void;
  onOpenCreateSubaccount: (acc: AccountWithBalance) => void;
  onOpenLedger: (id: string) => void;
  onOpenEditModal: (acc: AccountWithBalance) => void;
  onConfirmDelete: (id: string) => void;
}

export function CatalogoActionsCell({
  row,
  isPeriodLocked,
  isReadOnlyClient = false,
  isReadOnlySupportMode: isReadOnlySupportModeProp,
  canManageFiscalConfig: canManageFiscalConfigProp,
  isDeleting = false,
  confirmDeleteId,
  setConfirmDeleteId,
  onOpenCreateSubaccount,
  onOpenLedger,
  onOpenEditModal,
  onConfirmDelete
}: CatalogoActionsCellProps) {
  const companyCtx = useOptionalCompany();
  const canManageFiscal = canManageFiscalConfigProp ?? (companyCtx ? companyCtx.canManageFiscalConfig : !isReadOnlyClient);
  const isSupportOnly = isReadOnlySupportModeProp ?? Boolean(companyCtx?.isReadOnlySupportMode && !companyCtx?.isReadOnlyClient);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient || isSupportOnly;
  const blockedTooltip = isSupportOnly
    ? 'Modo Soporte (solo lectura): no permite modificar el catálogo'
    : isReadOnlyClient
      ? 'Tu rol Cliente (Solo lectura) no permite modificar el catálogo'
      : 'Periodo bloqueado ante el SAT';

  const hasMovements = row.periodCharges > 0 || row.periodCredits > 0;
  const hasInitialBal =
    toCents(row.initialBalance) !== 0 || toCents(row.initialBalanceComputed) !== 0;

  let deleteBlockReason: string | null = null;
  if (isWriteBlocked) {
    deleteBlockReason = blockedTooltip;
  } else if (!canManageFiscal) {
    deleteBlockReason = 'Solo un Contador o Socio puede eliminar cuentas del catálogo';
  } else if (!row.isAffectable) {
    deleteBlockReason = `No se puede eliminar ${row.code}: es una cuenta acumuladora`;
  } else if (hasMovements) {
    deleteBlockReason = `No se puede eliminar ${row.code}: tiene movimientos en el periodo`;
  } else if (hasInitialBal) {
    deleteBlockReason = `No se puede eliminar ${row.code}: tiene saldo inicial distinto de $0.00`;
  }

  const canDelete = deleteBlockReason === null;

  return (
    <div className="flex items-center justify-end gap-1 whitespace-nowrap">
      {row.level < 4 && (
        <IconButton
          size="sm"
          variant="export-outline"
          disabled={isWriteBlocked}
          onClick={(e) => {
            e.stopPropagation();
            onOpenCreateSubaccount(row);
          }}
          title={isWriteBlocked ? blockedTooltip : `Crear subcuenta hija bajo ${row.code}`}
          ariaLabel={`Crear subcuenta bajo ${row.code}`}
          icon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
        />
      )}
      <Button
        size="sm"
        variant="secondary"
        onClick={(e) => {
          e.stopPropagation();
          onOpenLedger(row.id);
        }}
        title={`Ver Libro Mayor / Auxiliar de ${row.code}`}
        aria-label={`Ver Libro Mayor de ${row.code}`}
        className="min-h-[32px] bg-blue-50! hover:bg-blue-100! text-blue-800! border-blue-200!"
        leftIcon={<BookOpen className="w-3.5 h-3.5" aria-hidden="true" />}
      >
        Mayor
      </Button>
      <IconButton
        size="sm"
        variant="ghost"
        disabled={isWriteBlocked}
        onClick={(e) => {
          e.stopPropagation();
          onOpenEditModal(row);
        }}
        title={isWriteBlocked ? blockedTooltip : `Editar cuenta ${row.code}`}
        ariaLabel={`Editar cuenta ${row.code}`}
        icon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
      />

      {canDelete && confirmDeleteId === row.id ? (
        <div onClick={(e) => e.stopPropagation()} className="inline-flex">
          <InlineConfirm
            tone="danger"
            confirmLabel={isDeleting ? 'Borrando...' : 'Confirmar'}
            cancelLabel="No"
            busy={isWriteBlocked || isDeleting}
            ariaLabel={`Confirmar eliminación de cuenta ${row.code}`}
            onConfirm={() => onConfirmDelete(row.id)}
            onCancel={() => setConfirmDeleteId(null)}
          />
        </div>
      ) : (
        <IconButton
          size="sm"
          variant="ghost"
          disabled={!canDelete}
          onClick={(e) => {
            e.stopPropagation();
            if (canDelete) setConfirmDeleteId(row.id);
          }}
          title={deleteBlockReason ?? 'Eliminar cuenta sin movimientos'}
          ariaLabel={deleteBlockReason ?? `Eliminar cuenta ${row.code}`}
          className="hover:text-red-700 hover:bg-red-50 disabled:hover:bg-transparent disabled:hover:text-slate-600"
          icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
        />
      )}
    </div>
  );
}
