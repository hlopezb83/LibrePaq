import {
  Check,
  CheckCircle2,
  Copy,
  CopyPlus,
  Pencil,
  Printer,
  RotateCcw,
  Send,
  Trash2,
  Undo2
} from 'lucide-react';
import { LibreCargaConcept } from './LibreCargaConcept';
import { Button, IconButton, InlineConfirm } from '../../components/ui';
import type { Poliza, PolizaReviewStatus } from '../../shared/types';

interface PolizaCardActionsProps {
  pol: Poliza;
  isWriteBlocked: boolean;
  isReadOnlyClient: boolean;
  effectiveCompanyRole?: string | null;
  isPeriodLocked: boolean;
  isCurrentPeriodLocked?: boolean;
  currentPeriod?: number;
  isDeleting?: boolean;
  isReversing?: boolean;
  isUpdatingReview?: boolean;
  copiedPolizaId: string | null;
  confirmDeleteId: string | null;
  confirmReverseId?: string | null;
  onCopyPoliza: (pol: Poliza) => void;
  onPrintPoliza?: (pol: Poliza) => void;
  onDuplicate: (pol: Poliza) => void;
  onReverse?: (pol: Poliza) => void;
  onConfirmReverse?: (pol: Poliza) => void;
  onCancelReverse?: () => void;
  onRequestReverse?: (id: string) => void;
  onEdit: (pol: Poliza) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
  onRequestDelete: (id: string) => void;
  onTransitionReviewStatus?: (pol: Poliza, reviewStatus: PolizaReviewStatus) => void;
}

export function PolizaCardActions({
  pol,
  isWriteBlocked,
  isReadOnlyClient,
  effectiveCompanyRole = null,
  isPeriodLocked,
  isCurrentPeriodLocked,
  currentPeriod,
  isDeleting = false,
  isReversing = false,
  isUpdatingReview = false,
  copiedPolizaId,
  confirmDeleteId,
  confirmReverseId = null,
  onCopyPoliza,
  onPrintPoliza,
  onDuplicate,
  onReverse,
  onConfirmReverse,
  onCancelReverse,
  onRequestReverse,
  onEdit,
  onConfirmDelete,
  onCancelDelete,
  onRequestDelete,
  onTransitionReviewStatus
}: PolizaCardActionsProps) {
  const canReverse = Boolean(onConfirmReverse || onReverse);
  const reverseTargetPeriod = String(currentPeriod ?? pol.periodo).padStart(2, '0');
  const isReversePeriodLocked = isCurrentPeriodLocked ?? isPeriodLocked;
  const reviewStatus: PolizaReviewStatus = pol.reviewStatus ?? 'APROBADA';
  const isAuxiliar = (effectiveCompanyRole || '').toUpperCase() === 'AUXILIAR';
  const canApproveOrReturn = !isReadOnlyClient && !isAuxiliar;
  const isApprovalLockedForActor = isAuxiliar && reviewStatus === 'APROBADA';
  const integrated = String(pol.origin) === 'LIBRECARGA' || pol.systemJobKey?.startsWith('LIBRECARGA:');
  const isEditDeleteBlocked = integrated || isWriteBlocked || isApprovalLockedForActor;
  const isReverseBlocked = integrated || isReversePeriodLocked || isReadOnlyClient || isApprovalLockedForActor;

  return (
    <div className="flex flex-wrap items-center gap-1.5 no-print">
      {onPrintPoliza && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onPrintPoliza(pol)}
          title="Imprimir / Exportar póliza en PDF formal"
          aria-label={`Imprimir PDF de póliza ${pol.tipo} #${pol.folio}`}
          leftIcon={<Printer className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
          className="min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0"
        >
          <span className="hidden sm:inline">PDF</span>
        </Button>
      )}

      <Button
        variant="secondary"
        size="sm"
        onClick={() => onCopyPoliza(pol)}
        title="Copiar asiento contable al portapapeles (texto formal con sumas iguales)"
        aria-label={`Copiar asiento de póliza ${pol.tipo} #${pol.folio}`}
        leftIcon={
          copiedPolizaId === pol.id ? (
            <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
          ) : (
            <Copy className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
          )
        }
        className="min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0"
      >
        {copiedPolizaId === pol.id ? (
          <span className="text-emerald-700 font-semibold">Copiado</span>
        ) : (
          <span className="hidden sm:inline">Copiar Asiento</span>
        )}
      </Button>

      <Button
        variant="secondary"
        size="sm"
        disabled={isWriteBlocked}
        onClick={() => onDuplicate(pol)}
        title={
          isReadOnlyClient
            ? 'Tu rol Cliente (Solo lectura) no permite duplicar pólizas'
            : isPeriodLocked
            ? 'Periodo bloqueado ante el SAT'
            : 'Duplicar esta póliza como plantilla para un nuevo registro'
        }
        aria-label={`Duplicar póliza ${pol.tipo} #${pol.folio}`}
        leftIcon={<CopyPlus className="w-3.5 h-3.5" aria-hidden="true" />}
        className={`min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 ${
          isWriteBlocked ? '' : 'text-blue-800! bg-blue-50! border-blue-200! hover:bg-blue-100!'
        }`}
      >
        <span className="hidden sm:inline">Duplicar</span>
      </Button>

      {canReverse && (
        confirmReverseId === pol.id ? (
          <InlineConfirm
            tone="warning"
            message={`Reverso en P${reverseTargetPeriod}`}
            confirmLabel={isReversing ? 'Revirtiendo...' : 'Confirmar'}
            cancelLabel="No"
            busy={isReverseBlocked || isReversing}
            ariaLabel={`Confirmar reverso de póliza ${pol.tipo} #${pol.folio} en P${reverseTargetPeriod}`}
            className="bg-amber-50 border-amber-300"
            onConfirm={() => (onConfirmReverse ? onConfirmReverse(pol) : onReverse?.(pol))}
            onCancel={() => onCancelReverse?.()}
          />
        ) : (
          <Button
            variant="secondary"
            size="sm"
            loading={isReversing}
            disabled={isReverseBlocked || isReversing}
            onClick={() => {
              if (isReverseBlocked) return;
              if (onRequestReverse) onRequestReverse(pol.id);
              else onReverse?.(pol);
            }}
            title={
              isReadOnlyClient
                ? 'Tu rol Cliente (Solo lectura) no permite generar pólizas inversas'
                : isReversePeriodLocked
                ? 'Periodo activo bloqueado ante el SAT'
                : 'Generar Póliza Inversa (Reversión)'
            }
            aria-label={`Generar Póliza Inversa (Reversión) de ${pol.tipo} #${pol.folio}`}
            leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
            className={`min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 ${
              isReverseBlocked || isReversing ? '' : 'text-amber-900! bg-amber-50! border-amber-200! hover:bg-amber-100!'
            }`}
          >
            <span className="hidden sm:inline">{isReversing ? 'Revirtiendo...' : 'Revertir'}</span>
          </Button>
        )
      )}

      {integrated && (
        <span className="self-center text-xs text-slate-600">
          Póliza de LibreCarga. Corrige el origen y aprueba el ajuste en Integraciones.
        </span>
      )}
      {onTransitionReviewStatus && !integrated && !isWriteBlocked && (
        <>
          {reviewStatus === 'BORRADOR' && (
            <Button
              variant="secondary"
              size="sm"
              disabled={isUpdatingReview}
              onClick={() => onTransitionReviewStatus(pol, 'REVISADA')}
              title={
                isUpdatingReview
                  ? 'Actualizando estado de revisión...'
                  : `Enviar a revisión póliza ${pol.tipo} #${pol.folio}`
              }
              aria-label={`Enviar a revisión póliza ${pol.tipo} #${pol.folio}`}
              className="min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0"
              leftIcon={<Send className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
            >
              <span className="hidden sm:inline">Enviar a revisión</span>
            </Button>
          )}
          {reviewStatus !== 'APROBADA' && canApproveOrReturn && (
            <Button
              variant="secondary"
              size="sm"
              disabled={isUpdatingReview}
              onClick={() => onTransitionReviewStatus(pol, 'APROBADA')}
              title={
                isUpdatingReview
                  ? 'Actualizando estado de revisión...'
                  : `Aprobar póliza ${pol.tipo} #${pol.folio}`
              }
              aria-label={`Aprobar póliza ${pol.tipo} #${pol.folio}`}
              className="min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 text-emerald-800! bg-emerald-50! border-emerald-200! hover:bg-emerald-100!"
              leftIcon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              <span className="hidden sm:inline">Aprobar</span>
            </Button>
          )}
          {reviewStatus !== 'BORRADOR' && canApproveOrReturn && (
            <Button
              variant="secondary"
              size="sm"
              disabled={isUpdatingReview}
              onClick={() => onTransitionReviewStatus(pol, 'BORRADOR')}
              title={
                isUpdatingReview
                  ? 'Actualizando estado de revisión...'
                  : `Devolver a borrador póliza ${pol.tipo} #${pol.folio}`
              }
              aria-label={`Devolver a borrador póliza ${pol.tipo} #${pol.folio}`}
              className="min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0"
              leftIcon={<Undo2 className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
            >
              <span className="hidden sm:inline">Devolver a borrador</span>
            </Button>
          )}
        </>
      )}

      {integrated ? (
        <LibreCargaConcept key={pol.id} pol={pol}
          disabled={isWriteBlocked || isPeriodLocked || isReadOnlyClient || isAuxiliar} />
      ) : (
      <Button
        variant="secondary"
        size="sm"
        disabled={isEditDeleteBlocked}
        onClick={() => onEdit(pol)}
        title={
          isReadOnlyClient
            ? 'Tu rol Cliente (Solo lectura) no permite editar pólizas'
            : isPeriodLocked
            ? 'Periodo bloqueado ante el SAT'
            : isApprovalLockedForActor
            ? 'Póliza aprobada: solo un Contador o Socio puede editarla'
            : 'Editar póliza'
        }
        aria-label={`Editar póliza ${pol.tipo} #${pol.folio}`}
        leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
        className="min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0"
      >
        <span>Editar</span>
      </Button>
      )}

      {confirmDeleteId === pol.id ? (
        <InlineConfirm
          tone="danger"
          confirmLabel={isDeleting ? 'Borrando...' : 'Confirmar'}
          cancelLabel="No"
          busy={isEditDeleteBlocked || isDeleting}
          ariaLabel={`Confirmar eliminación de póliza ${pol.tipo} #${pol.folio}`}
          onConfirm={() => onConfirmDelete(pol.id)}
          onCancel={onCancelDelete}
        />
      ) : (
        <IconButton
          size="sm"
          variant="ghost"
          disabled={isEditDeleteBlocked}
          onClick={() => {
            if (!isEditDeleteBlocked) onRequestDelete(pol.id);
          }}
          title={
            isReadOnlyClient
              ? 'Tu rol Cliente (Solo lectura) no permite eliminar pólizas'
              : isPeriodLocked
              ? 'Periodo bloqueado ante el SAT'
              : isApprovalLockedForActor
              ? 'Póliza aprobada: solo un Contador o Socio puede eliminarla'
              : 'Eliminar póliza'
          }
          ariaLabel={`Eliminar póliza ${pol.tipo} #${pol.folio}`}
          className="text-slate-600 hover:text-red-700 hover:bg-red-50"
          icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
        />
      )}
    </div>
  );
}
