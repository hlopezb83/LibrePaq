import { CheckCircle2, Send, Undo2 } from 'lucide-react';
import { Button } from '../../components/ui';
import type { prepararAccionesPoliza } from './PolizaCardActions';

type Estado = ReturnType<typeof prepararAccionesPoliza>;

type Props = {
  estado: Estado;
};

export function RevisionDeAsiento({
  estado
}: Props) {
  const {
    pol, isWriteBlocked, isUpdatingReview, onTransitionReviewStatus, reviewStatus,
    canApproveOrReturn, integrated
  } = estado;
  return (
    <>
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
    </>
  );
}
