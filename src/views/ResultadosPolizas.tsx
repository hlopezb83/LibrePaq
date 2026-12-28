import { ListBlocks } from '../components/ListBlocks';
import { Fragment } from 'react';
import { AlertCircle, FilePlus2, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { Button, EmptyState, Kbd, getButtonClasses } from '../components/ui';
import { useUIModal } from '../context/UIModalContext';
import { toFriendlyErrorMessage } from '../lib/friendly-error';
import { MESES_SAT } from '../shared/sat-constants';
import { PolizasLoadingSkeleton } from './polizas/PolizasLoadingSkeleton';
import { PolizaCardItem } from './polizas/PolizaCardItem';
import { usePolizasManager } from './polizas/usePolizasManager';

type Props = {
  m: ReturnType<typeof usePolizasManager>;
  openLedger: ReturnType<typeof useUIModal>['openLedger'];
  handlePrintPdf: (list: Props['m']['filteredPolizas'], title?: string) => void;
};

export function ResultadosPolizas({ m, openLedger, handlePrintPdf }: Props) {
  const hasFiltersActive = m.polizas.length > 0 || m.hasAdvancedFilters;
  const blockedNewTitle = m.isReadOnlyClient
    ? 'Tu rol Cliente (Solo lectura) no permite capturar pólizas'
    : m.isPeriodLocked
    ? 'Periodo fiscal bloqueado ante el SAT'
    : undefined;
  return m.isError ? (
    <div role="alert">
      <EmptyState
        variant="card"
        tone="red"
        icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
        title="Error al cargar las pólizas del periodo"
        description={toFriendlyErrorMessage(
          m.error,
          'Error de conexión con el servidor contable.'
        )}
        actions={
          <Button
            variant="primary"
            size="md"
            onClick={() => void m.refetch()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Reintentar
          </Button>
        }
      />
    </div>
  ) : m.isLoading ? (
    <PolizasLoadingSkeleton />
  ) : m.linked && !m.filteredPolizas.length ? (
    <p role="status">No se encontró la póliza vinculada en esta empresa y periodo. Verifica el enlace o vuelve al listado.</p>
  ) : m.filteredPolizas.length === 0 ? (
    <EmptyState
      variant="card"
      tone="blue"
      icon={<FilePlus2 className="w-6 h-6" aria-hidden="true" />}
      title={
        hasFiltersActive
          ? 'Ninguna póliza coincide con los filtros actuales'
          : 'No se encontraron pólizas en este periodo'
      }
      description={
        hasFiltersActive
          ? 'Ajusta o limpia los filtros de búsqueda, tipo, periodo o monto para ver todas las pólizas registradas.'
          : m.isReadOnlyClient
          ? 'No hay pólizas registradas en este periodo. Tu rol Cliente (Solo lectura) permite consultar otros periodos desde el selector superior o revisar los comprobantes en la Bóveda ADD.'
          : 'Inicia capturando una póliza contable con cuadre automático, o genera pólizas en lote desde tus facturas CFDI 4.0.'
      }
      actions={
        hasFiltersActive ? (
          <>
            <Button variant="primary" size="lg" onClick={m.clearAllFilters}>
              Limpiar filtros
            </Button>
            <Button
              variant="secondary"
              size="lg"
              disabled={m.isWriteBlocked}
              title={blockedNewTitle}
              onClick={m.openNewPolizaModal}
              leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            >
              Capturar Nueva Póliza
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="primary"
              size="lg"
              disabled={m.isWriteBlocked}
              title={blockedNewTitle}
              onClick={m.openNewPolizaModal}
              leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            >
              <span>Capturar Nueva Póliza</span>
              {!m.isWriteBlocked && (
                <Kbd tone="dark" className="bg-blue-900/80! border-blue-500/40! text-blue-200!">
                  Alt+N
                </Kbd>
              )}
            </Button>
            <Link to="/add" className={getButtonClasses('secondary', 'lg')}>
              <Sparkles className="w-4 h-4 text-emerald-600" aria-hidden="true" />
              <span>Ir a Bóveda ADD</span>
            </Link>
          </>
        )
      }
    />
  ) : (
    <div className="space-y-4">
      <ListBlocks block={m.block} label="Páginas de pólizas" />
      {(() => {
        const isMultiPeriod = m.periodScope !== 'CURRENT';
        const periodCounts = new Map<number, number>();
        if (isMultiPeriod) {
          for (const item of m.filteredPolizas) {
            periodCounts.set(item.periodo, (periodCounts.get(item.periodo) ?? 0) + 1);
          }
        }
        return m.filteredPolizas.map((pol, idx) => {
          const showPeriodHeader =
            isMultiPeriod && (idx === 0 || m.filteredPolizas[idx - 1]?.periodo !== pol.periodo);
          const periodTag = pol.periodo === 13 ? 'P13' : `P${String(pol.periodo).padStart(2, '0')}`;
          const mesNombre =
            pol.periodo === 13
              ? 'Cierre Anual'
              : MESES_SAT.find((mes) => mes.periodo === pol.periodo)?.nombre || `Periodo ${pol.periodo}`;
          const periodCount = m.summary?.periods[pol.periodo] ?? periodCounts.get(pol.periodo) ?? 0;
          const isExpanded = !!m.linked || !m.compactMode || Boolean(m.expandedIds[pol.id]);
          const isExactMatch = m.linked?.id === pol.id ||
            Boolean(m.searchQuery.trim()) &&
            (String(pol.folio) === m.searchQuery.trim() ||
              `${pol.tipo} #${pol.folio}`.toLowerCase() === m.searchQuery.trim().toLowerCase());

          return (
            <Fragment key={pol.id}>
              {showPeriodHeader && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100/90 border border-slate-200/80 text-xs">
                  <span className="font-bold text-slate-800">
                    {periodTag} - {mesNombre} {pol.ejercicio}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {periodCount} póliza{periodCount === 1 ? '' : 's'}
                  </span>
                </div>
              )}
              <PolizaCardItem
                pol={pol}
                showPeriodPrefix={isMultiPeriod}
                isExpanded={isExpanded}
                compactMode={!m.linked && m.compactMode}
                isExactMatch={isExactMatch}
                isPeriodLocked={
                  m.periodScope !== 'CURRENT'
                    ? Boolean(m.periodLocksMap[pol.periodo])
                    : m.isPeriodLocked
                }
                isCurrentPeriodLocked={m.isPeriodLocked}
                currentPeriod={m.currentPeriod}
                businessSegments={m.businessSegments}
                isReadOnlyClient={m.isReadOnlyClient}
                effectiveCompanyRole={m.effectiveCompanyRole}
                isDeleting={m.deletePolizaMutation.isPending && m.deletePolizaMutation.variables === pol.id}
                isReversing={m.reversePolizaMutation.isPending && m.reversePolizaMutation.variables?.id === pol.id}
                isUpdatingReview={m.reviewStatusMutation.isPending && m.reviewStatusMutation.variables?.polizaId === pol.id}
                copiedPolizaId={m.copiedPolizaId}
                confirmDeleteId={m.confirmDeleteId}
                confirmReverseId={m.confirmReverseId}
                onToggleExpand={(id) =>
                  m.setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
                }
                onCopyPoliza={m.handleCopyPoliza}
                onPrintPoliza={(p) => handlePrintPdf([p], `${p.tipo} #${p.folio}`)}
                onDuplicate={m.openDuplicatePolizaModal}
                onConfirmReverse={(p) => m.reversePolizaMutation.mutate(p)}
                onCancelReverse={() => m.setConfirmReverseId(null)}
                onRequestReverse={(id) => {
                  m.setConfirmDeleteId(null);
                  m.setConfirmReverseId(id);
                }}
                onEdit={m.openEditPolizaModal}
                onConfirmDelete={(id) => m.deletePolizaMutation.mutate(id)}
                onCancelDelete={() => m.setConfirmDeleteId(null)}
                onRequestDelete={(id) => {
                  m.setConfirmReverseId(null);
                  m.setConfirmDeleteId(id);
                }}
                onTransitionReviewStatus={(p, reviewStatus) => m.reviewStatusMutation.mutate({ polizaId: p.id, reviewStatus })}
                onOpenLedger={openLedger}
              />
            </Fragment>
          );
        });
      })()}
    </div>
  );
}
