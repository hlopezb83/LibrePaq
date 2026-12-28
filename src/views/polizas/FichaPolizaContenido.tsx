import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { IconButton, SectionCard, StatusBadge } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { RatificacionAdd } from './RatificacionAdd';
import { CruceDePoliza } from './CruceDePoliza';
import { PolizaCardActions } from './PolizaCardActions';
import { PolizaCardMovementsTable } from './PolizaCardMovementsTable';
import type { useFichaPoliza } from './PolizaCardItem';
import { ComprobantesDeAsiento } from './ComprobantesDeAsiento';

export function FichaPolizaContenido(estado: ReturnType<typeof useFichaPoliza>) {
  const {
    pol, isExpanded, compactMode, isExactMatch, isPeriodLocked, isCurrentPeriodLocked,
    currentPeriod, isReadOnlyClient, effectiveCompanyRole, isDeleting, isReversing,
    isUpdatingReview, copiedPolizaId, confirmDeleteId, confirmReverseId, onToggleExpand,
    onCopyPoliza, onPrintPoliza, onDuplicate, onReverse, onConfirmReverse, onCancelReverse,
    onRequestReverse, onEdit, onConfirmDelete, onCancelDelete, onRequestDelete,
    onTransitionReviewStatus, onOpenLedger, businessSegments, isWriteBlocked, folioLabel,
    discrepancyAmount, tipoChipClasses
  } = estado;

  const pending = pol.movements.filter(m => m.accountCode === '999-99-999').length;
  const [check,refresh] = useState(0);
  return (
    <SectionCard
      as="div"
      className={`p-0! overflow-x-clip transition avoid-page-break ${
        isExactMatch ? 'border-blue-500! ring-2 ring-blue-500/30' : ''
      }`}
    >
      <div className="p-4 bg-slate-50/90 border-b border-slate-200 flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 2xl:flex-1">
          {compactMode && (
            <IconButton
              size="sm"
              variant="secondary"
              onClick={() => onToggleExpand(pol.id)}
              aria-expanded={isExpanded}
              title={isExpanded ? 'Ocultar detalle de partidas' : 'Ver detalle de partidas'}
              ariaLabel={`${isExpanded ? 'Ocultar' : 'Mostrar'} partidas de póliza ${pol.tipo} #${pol.folio}`}
              className="min-h-[36px] min-w-[36px] sm:min-h-0! sm:min-w-0! sm:w-7! sm:h-7!"
              icon={
                isExpanded ? (
                  <ChevronUp className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                )
              }
            />
          )}
          <CopyableChip
            value={folioLabel}
            label={folioLabel}
            ariaLabel={`Copiar folio ${folioLabel}`}
            title={`Copiar folio ${folioLabel}`}
            className={`px-2.5! py-1! text-xs! font-bold shrink-0 ${tipoChipClasses}`}
          />
          <span className="font-mono tabular-nums text-xs text-slate-600 shrink-0">
            {formatShortDate(pol.fecha)}
          </span>
          <h2
            title={pol.concepto}
            className="text-sm font-bold text-slate-900 min-w-0 max-w-full line-clamp-2 sm:line-clamp-1 2xl:truncate"
          >
            {pol.concepto}
          </h2>
          {compactMode && (
            <button
              type="button"
              onClick={() => onToggleExpand(pol.id)}
              aria-expanded={isExpanded}
              aria-controls={`poliza-movements-${pol.id}`}
              aria-label={`${isExpanded ? 'Ocultar' : 'Mostrar'} ${pol.movements.length} partida${pol.movements.length === 1 ? '' : 's'} de póliza ${pol.tipo} #${pol.folio}`}
              title={isExpanded ? 'Ocultar detalle de partidas' : 'Expandir para ver partidas'}
              className="min-h-[28px] inline-flex items-center cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <StatusBadge tone="slate" className="font-mono tabular-nums hover:bg-slate-200 transition-colors">
                {pol.movements.length} partida{pol.movements.length === 1 ? '' : 's'}
              </StatusBadge>
            </button>
          )}
          {pol.origin === 'ADD_AUTO' && (
            <StatusBadge tone="blue" icon={<Sparkles className="w-3 h-3" aria-hidden="true" />}>
              Auto ADD
            </StatusBadge>
          )}
          {(() => {
            const st = pol.reviewStatus ?? 'APROBADA';
            if (pol.origin === 'ADD_AUTO' && st === 'APROBADA' && (!pol.approvedBy?.trim() || !pol.approvedAt)) {
              return <div className="basis-full space-y-1 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 text-amber-950">
                  <strong>Aprobación histórica</strong>
                  <StatusBadge tone="amber">{isExpanded ? 'Datos incompletos' : 'Constancia pendiente en el registro original'}</StatusBadge>
                  <span>Figura como aprobada. {!pol.approvedBy?.trim() && !pol.approvedAt ? 'Faltan el responsable y la fecha.' :
                    !pol.approvedBy?.trim() ? 'Falta el responsable.' : 'Falta la fecha.'}</span>
                </div>
                {!isReadOnlyClient && !isUpdatingReview && !isDeleting && !isReversing && (
                  <div className="flex flex-wrap items-center gap-1.5 text-slate-800">
                    <strong>Ratificación de esta versión</strong>
                    <RatificacionAdd key={check} pol={pol} locked={isPeriodLocked} consult={isExactMatch && isExpanded} />
                  </div>
                )}
              </div>;
            }
            const tone = st === 'BORRADOR' ? 'amber' : st === 'REVISADA' ? 'blue' : 'emerald';
            const label = st === 'BORRADOR' ? 'Borrador' : st === 'REVISADA' ? 'Revisada' : 'Aprobada';
            return <StatusBadge tone={tone}>{label}{pol.origin === 'ADD_AUTO' && st === 'APROBADA' &&
              ' · Con responsable y fecha'}</StatusBadge>;
          })()}
          <ComprobantesDeAsiento estado={estado} />
        </div>

        <div className="flex flex-wrap items-center justify-between 2xl:justify-end gap-2.5 shrink-0 min-w-0">
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
            <div>
              <span className="text-slate-600 mr-1">Cargos:</span>
              <strong className="text-slate-900 tabular-nums">{formatCurrency(pol.totalCargos)}</strong>
            </div>
            <div>
              <span className="text-slate-600 mr-1">Abonos:</span>
              <strong className="text-slate-900 tabular-nums">{formatCurrency(pol.totalAbonos)}</strong>
            </div>
          </div>

          {pending > 0 && <StatusBadge tone="amber" className="text-xs! font-semibold!"
            icon={<AlertTriangle className="size-3.5" aria-hidden="true" />}>
            {pending} de {pol.movements.length} partidas por clasificar
          </StatusBadge>}
          {pol.isBalanced ? (
            pending > 0 ? <span className="text-xs text-slate-600">Sumas iguales</span> :
              <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>Cuadrada</StatusBadge>
          ) : (
            <StatusBadge
              tone="red"
              icon={<AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}
              className="font-mono tabular-nums"
            >
              Descuadrada ({formatCurrency(discrepancyAmount)})
            </StatusBadge>
          )}

          <PolizaCardActions grouped={isExactMatch}
            pol={pol}
            isWriteBlocked={isWriteBlocked}
            isReadOnlyClient={isReadOnlyClient}
            effectiveCompanyRole={effectiveCompanyRole}
            isPeriodLocked={isPeriodLocked}
            isCurrentPeriodLocked={isCurrentPeriodLocked}
            currentPeriod={currentPeriod}
            isDeleting={isDeleting}
            isReversing={isReversing}
            isUpdatingReview={isUpdatingReview}
            copiedPolizaId={copiedPolizaId}
            confirmDeleteId={confirmDeleteId}
            confirmReverseId={confirmReverseId}
            onCopyPoliza={onCopyPoliza}
            onPrintPoliza={onPrintPoliza}
            onDuplicate={onDuplicate}
            onReverse={onReverse}
            onConfirmReverse={onConfirmReverse}
            onCancelReverse={onCancelReverse}
            onRequestReverse={onRequestReverse}
            onEdit={onEdit}
            onConfirmDelete={onConfirmDelete}
            onCancelDelete={onCancelDelete}
            onRequestDelete={onRequestDelete}
            onTransitionReviewStatus={onTransitionReviewStatus}
          />
        </div>
      </div>

      {isExpanded && (
        <div id={`poliza-movements-${pol.id}`}>
          {!isReadOnlyClient && <CruceDePoliza pol={pol} manual={!isExactMatch}
            onRefresh={() => refresh(value => value + 1)} />}
          <PolizaCardMovementsTable
            pol={pol}
            businessSegments={businessSegments}
            onOpenLedger={onOpenLedger}
          />
        </div>
      )}
    </SectionCard>
  );
}
