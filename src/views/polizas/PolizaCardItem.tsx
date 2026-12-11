import React from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  Sparkles
} from 'lucide-react';
import { Button, IconButton, SectionCard, StatusBadge } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { BusinessSegment, Poliza, PolizaReviewStatus } from '../../shared/types';
import { PolizaCardActions } from './PolizaCardActions';
import { PolizaCardMovementsTable } from './PolizaCardMovementsTable';
import { collectPolizaUniqueUuids } from './filterPolizas';

export interface PolizaCardItemProps {
  pol: Poliza;
  isExpanded: boolean;
  compactMode: boolean;
  isExactMatch: boolean;
  isPeriodLocked: boolean;
  isCurrentPeriodLocked?: boolean;
  currentPeriod?: number;
  showPeriodPrefix?: boolean;
  isReadOnlyClient?: boolean;
  effectiveCompanyRole?: string | null;
  isDeleting?: boolean;
  isReversing?: boolean;
  isUpdatingReview?: boolean;
  copiedPolizaId: string | null;
  confirmDeleteId: string | null;
  confirmReverseId?: string | null;
  onToggleExpand: (id: string) => void;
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
  onOpenLedger: (accountId: string) => void;
  businessSegments?: BusinessSegment[];
}

function PolizaCardItemBase({
  pol,
  isExpanded,
  compactMode,
  isExactMatch,
  isPeriodLocked,
  isCurrentPeriodLocked,
  currentPeriod,
  showPeriodPrefix = false,
  isReadOnlyClient = false,
  effectiveCompanyRole = null,
  isDeleting = false,
  isReversing = false,
  isUpdatingReview = false,
  copiedPolizaId,
  confirmDeleteId,
  confirmReverseId = null,
  onToggleExpand,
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
  onTransitionReviewStatus,
  onOpenLedger,
  businessSegments = []
}: PolizaCardItemProps) {
  const { copiedKey: copiedUuid, copy } = useCopyToClipboard<string>(2000);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const periodTag = pol.periodo === 13 ? 'P13' : `P${String(pol.periodo).padStart(2, '0')}`;
  const folioLabel = showPeriodPrefix ? `${periodTag} · ${pol.tipo} #${pol.folio}` : `${pol.tipo} #${pol.folio}`;
  const allUuids = collectPolizaUniqueUuids(pol);
  const discrepancyAmount = Math.abs(pol.totalCargos - pol.totalAbonos);
  const tipoTone =
    pol.tipo === 'INGRESO'
      ? 'emerald'
      : pol.tipo === 'EGRESO'
      ? 'amber'
      : pol.tipo === 'ORDEN'
      ? 'purple'
      : 'blue';
  const tipoChipClasses =
    tipoTone === 'emerald'
      ? 'bg-emerald-50! text-emerald-800! border-emerald-200! hover:bg-emerald-100!'
      : tipoTone === 'amber'
      ? 'bg-amber-50! text-amber-800! border-amber-200! hover:bg-amber-100!'
      : tipoTone === 'purple'
      ? 'bg-purple-50! text-purple-800! border-purple-200! hover:bg-purple-100!'
      : 'bg-blue-50! text-blue-800! border-blue-200! hover:bg-blue-100!';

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
            const tone = st === 'BORRADOR' ? 'amber' : st === 'REVISADA' ? 'blue' : 'emerald';
            const label = st === 'BORRADOR' ? 'Borrador' : st === 'REVISADA' ? 'Revisada' : 'Aprobada';
            return <StatusBadge tone={tone}>{label}</StatusBadge>;
          })()}
          {allUuids.length > 0 && (
            <div className="inline-flex flex-wrap items-center gap-1">
              {allUuids.length > 1 && (
                <StatusBadge tone="purple" shape="tag">
                  {allUuids.length} CFDIs
                </StatusBadge>
              )}
              {allUuids.slice(0, 3).map((uuid) => (
                <Button
                  key={uuid}
                  variant="secondary"
                  size="sm"
                  onClick={() => void copy(uuid, uuid)}
                  title={`Copiar UUID fiscal completo: ${uuid}`}
                  aria-label={`Copiar UUID fiscal ${uuid}`}
                  className="py-0.5! px-2! gap-1! rounded-md! text-[11px]! font-mono font-normal! bg-slate-100! hover:bg-blue-50! text-slate-700! hover:text-blue-800! border-slate-200! hover:border-blue-300! shadow-none! group"
                >
                  {copiedUuid === uuid ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                      <span className="text-emerald-700 font-semibold">Copiado</span>
                    </>
                  ) : (
                    <>
                      <FileCode2 className="w-3 h-3 text-slate-600 group-hover:text-blue-600" aria-hidden="true" />
                      <span>UUID: {uuid.slice(0, 10)}...</span>
                      <Copy className="w-2.5 h-2.5 text-slate-600 group-hover:text-blue-600 opacity-75 group-hover:opacity-100" aria-hidden="true" />
                    </>
                  )}
                </Button>
              ))}
              {allUuids.length > 3 && (
                <span
                  title={`CFDIs adicionales: ${allUuids.slice(3).join(', ')}`}
                  className="text-[11px] font-mono tabular-nums text-slate-600"
                >
                  +{allUuids.length - 3}
                </span>
              )}
              <span className="visually-hidden" aria-live="polite">
                {copiedUuid ? `UUID ${copiedUuid} copiado al portapapeles` : ''}
              </span>
            </div>
          )}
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

          {pol.isBalanced ? (
            <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>
              Cuadrada
            </StatusBadge>
          ) : (
            <StatusBadge
              tone="red"
              icon={<AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}
              className="font-mono tabular-nums"
            >
              Descuadrada ({formatCurrency(discrepancyAmount)})
            </StatusBadge>
          )}

          <PolizaCardActions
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

export const PolizaCardItem = React.memo(PolizaCardItemBase);
