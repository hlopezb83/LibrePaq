import { useEffect, useRef } from 'react';
import { McpProposalsLink } from './librecarga/McpProposalsLink';
import { countMovementsMissingAccount } from './polizas/polizaEditorHelpers';
import { Button } from '../components/ui';
import { useToast } from '../context/ToastContext';
import { useUIModal } from '../context/UIModalContext';
import { AsambleaTraspasoModal } from './polizas/AsambleaTraspasoModal';
import { PedimentoEditorModal } from './polizas/PedimentoEditorModal';
import { PolizasFilterBar } from './polizas/PolizasFilterBar';
import { PolizaEditorModal } from './polizas/PolizaEditorModal';
import { buildPolizaEditorGroups } from './polizas/poliza-editor.types';
import { PolizaImportModal } from './polizas/PolizaImportModal';
import { PolizaTemplatesModal } from './polizas/PolizaTemplatesModal';
import { printPolizasFormalPdf } from './polizas/polizaPrintDocument';
import { usePolizasManager } from './polizas/usePolizasManager';
import { useAvisoCruces } from './polizas/AvisoCruces';
import { useCambioRep } from './polizas/CambioRep';
import { ResultadosPolizas } from './ResultadosPolizas';
import { EtiquetasBancarias } from '../components/account-picker/AccountPickerCombobox';

export function PolizasView() {
  const m = usePolizasManager();
  const cruces = useAvisoCruces(m);
  const rep = useCambioRep(m, m.savePolizaMutation.isPending || cruces.checking);
  const { openLedger } = useUIModal();
  const toast = useToast();

  const handlePrintPdf = (list: typeof m.filteredPolizas, title?: string) => {
    const ok = printPolizasFormalPdf(list, m.activeCompany, title);
    if (!ok) {
      toast.warning(
        'Ventana de impresión bloqueada',
        'Habilita las ventanas emergentes (pop-ups) para imprimir o guardar el PDF formal.'
      );
    }
  };

  const printAll = () => {
    if (!m.summary || m.summary.ids.length === m.filteredPolizas.length) return handlePrintPdf(m.filteredPolizas);
    const win = window.open('', '_blank', 'width=980,height=820');
    if (!win) return toast.warning('Habilita las ventanas emergentes para imprimir.');
    win.document.body.textContent = 'Cargando todas las pólizas…';
    void m.readAll(m.filteredPolizas).then(list => printPolizasFormalPdf(list, m.activeCompany, undefined, win))
      .catch(() => { win.close(); toast.error('No se pudo cargar la lista completa de pólizas.'); });
  };

  const target = useRef<HTMLDivElement>(null);
  const linkedId = m.linked?.id;
  const ready = !m.isLoading && !m.isError && m.filteredPolizas.length === 1;
  useEffect(() => {
    if (!linkedId || !ready) return;
    const heading = target.current?.querySelector('h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      target.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [linkedId, ready]);

  const editor = buildPolizaEditorGroups({
    ...m,
    isPendingSave: m.savePolizaMutation.isPending || cruces.checking || rep.checking,
    onClose: () => m.setIsEditorOpen(false),
    onSave: () => {
      if (m.isEditorPeriodLocked || !m.isBalanced || countMovementsMissingAccount(m.movements) || m.savePolizaMutation.isPending) return;
      return rep.save(() => cruces.save(() => m.savePolizaMutation.mutateAsync())).catch(() => undefined);
    }
  });

  return (
    <div className="space-y-4">
      {cruces.result}
      {!m.linked && <McpProposalsLink label="Solicitudes pendientes de IA" />}
      {m.linked && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700">
          <span>{m.searchQuery ? 'Póliza vinculada al CFDI' : 'Póliza solicitada'} · P{String(m.linked.period).padStart(2, '0')}/{m.linked.year}{m.historical ? ' · Consulta histórica de solo lectura' : ''}</span>
          <Button variant="secondary" size="sm" onClick={m.clearAllFilters}>Ver todas las pólizas del periodo activo</Button>
        </div>
      )}
      {/* Cabecera, Filtros y Acciones */}
      {!m.linked && <PolizasFilterBar busy={m.isLoading} unavailable={m.isError}
        currentYear={m.currentYear}
        currentPeriod={m.currentPeriod}
        summary={m.summary}
        polizas={m.polizas}
        filteredPolizas={m.filteredPolizas}
        filterTipo={m.filterTipo}
        setFilterTipo={m.setFilterTipo}
        originFilter={m.originFilter}
        setOriginFilter={m.setOriginFilter}
        searchQuery={m.searchQuery}
        setSearchQuery={m.setSearchQuery}
        periodScope={m.periodScope}
        setPeriodScope={m.setPeriodScope}
        periodFrom={m.periodFrom}
        setPeriodFrom={m.setPeriodFrom}
        periodTo={m.periodTo}
        setPeriodTo={m.setPeriodTo}
        minAmount={m.minAmount}
        setMinAmount={m.setMinAmount}
        maxAmount={m.maxAmount}
        setMaxAmount={m.setMaxAmount}
        hasAdvancedFilters={m.hasAdvancedFilters}
        onClearFilters={m.clearAllFilters}
        compactMode={m.compactMode}
        setCompactMode={(updater) => {
          m.setCompactMode((prev) => {
            const next = updater(prev);
            if (next) m.setExpandedIds({});
            return next;
          });
        }}
        filteredTotals={m.filteredPolizasTotals}
        isPeriodLocked={m.isPeriodLocked}
        isPeriod13Locked={m.isPeriod13Locked}
        isReadOnlyClient={m.isReadOnlyClient}
        hasPolizasToExport={m.filteredPolizas.length > 0}
        onNewPoliza={m.openNewPolizaModal}
        onOpenTemplatesModal={() => m.setIsTemplatesModalOpen(true)}
        onOpenImportModal={() => {
          if (!m.isReadOnlyClient) m.setIsImportModalOpen(true);
        }}
        onOpenAsambleaModal={() => {
          if (!m.isWriteBlocked) m.setIsAsambleaModalOpen(true);
        }}
        onOpenPedimentoModal={() => {
          if (!m.isWriteBlocked) m.setIsPedimentoModalOpen(true);
        }}
        onExportCsv={m.handleExportPolizasCsv}
        onPrintPdf={printAll}
        onCloseYear={() => m.closeYearMutation.mutateAsync().catch(() => undefined)}
        isCloseYearPending={m.closeYearMutation.isPending}
      />}

      <div ref={target} className="scroll-mt-40 min-w-0">
        <ResultadosPolizas m={m} openLedger={openLedger} handlePrintPdf={handlePrintPdf} />
      </div>

      {/* Modal de Captura o Edición de Pólizas */}
      <EtiquetasBancarias value={m.bankLabels}>
        <PolizaEditorModal
          avisoCruces={<>{rep.panel}{cruces.warning}</>}
          dialogRef={m.dialogRef}
          isOpen={m.isEditorOpen}
          {...editor}
        />
      </EtiquetasBancarias>

      <PedimentoEditorModal
        isOpen={m.isPedimentoModalOpen} onClose={() => m.setIsPedimentoModalOpen(false)}
        currentYear={m.currentYear ?? 2026} currentPeriod={m.currentPeriod ?? 10}
        isPeriodLocked={m.isPeriodLocked} isReadOnlyClient={m.isReadOnlyClient}
        accounts={m.affectableAccounts} onSavePoliza={(data) => m.createPedimentoMutation.mutate(data)}
        isSaving={m.createPedimentoMutation.isPending}
      />
      <PolizaTemplatesModal
        isOpen={m.isTemplatesModalOpen} onClose={() => m.setIsTemplatesModalOpen(false)}
        companyId={m.activeCompanyId} isWriteBlocked={m.isWriteBlocked}
        templates={m.polizaTemplates} affectableAccounts={m.affectableAccounts}
        onApplyTemplate={m.openNewPolizaWithTemplate}
      />
      <PolizaImportModal
        isOpen={m.isImportModalOpen} onClose={() => m.setIsImportModalOpen(false)}
        companyId={m.activeCompanyId} currentYear={m.currentYear ?? 2026}
        affectableAccounts={m.affectableAccounts} isReadOnlyClient={m.isReadOnlyClient}
      />
      <AsambleaTraspasoModal
        isOpen={m.isAsambleaModalOpen} onClose={() => m.setIsAsambleaModalOpen(false)}
        companyId={m.activeCompanyId} currentYear={m.currentYear ?? 2026}
        currentPeriod={m.currentPeriod ?? 1} isPeriodLocked={m.isPeriodLocked}
        isReadOnlyClient={m.isReadOnlyClient} accounts={m.accounts}
      />
    </div>
  );
}
