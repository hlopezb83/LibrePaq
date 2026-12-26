import { Check, Copy, CopyPlus, Pencil, Printer, RotateCcw, Trash2 } from 'lucide-react';
import { LibreCargaConcept } from './LibreCargaConcept';
import { Button, IconButton, InlineConfirm } from '../../components/ui';
import type { prepararAccionesPoliza } from './PolizaCardActions';
import { RevisionDeAsiento } from './RevisionDeAsiento';

export function AccionesPoliza(estado: ReturnType<typeof prepararAccionesPoliza>) {
  const {
    pol, isWriteBlocked, isReadOnlyClient, isPeriodLocked, isDeleting, isReversing,
    copiedPolizaId, confirmDeleteId, confirmReverseId, onCopyPoliza, onPrintPoliza,
    onDuplicate, onReverse, onConfirmReverse, onCancelReverse, onRequestReverse, onEdit,
    onConfirmDelete, onCancelDelete, onRequestDelete, canReverse, reverseTargetPeriod,
    isReversePeriodLocked, isAuxiliar, isApprovalLockedForActor, integrated,
    isEditDeleteBlocked, isReverseBlocked
  } = estado;

  const other = (
    <div className="flex flex-wrap items-center gap-1.5">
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
      <RevisionDeAsiento estado={estado} />

      <div className="border-l border-slate-300 pl-2">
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
    </div>
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5 no-print">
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

      {estado.grouped ? <details className="min-w-0">
        <summary className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">Más acciones</summary>
        <div className="mt-2">{other}</div>
      </details> : other}
    </div>
  );
}
