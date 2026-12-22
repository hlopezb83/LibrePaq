import { FiscalDossier } from './fiscal-bancos/FiscalDossier';
import { MESES_SAT } from '../shared/sat-constants';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { Button, EmptyState, InlineConfirm, SectionCard } from '../components/ui';
import { toFriendlyErrorMessage } from '../lib/friendly-error';
import { ReportesHeaderBar } from './reportes/ReportesHeaderBar';
import type { useVistaReportes } from './ReportesView';
import { InformesContables } from './InformesContables';

export function EstadoDeReportes(estado: ReturnType<typeof useVistaReportes>) {
  const {
    openDeliverables, isReadOnlyClient, setActiveTab, data, isLoading, isError, error,
    refetch, isPeriodLocked, handleExportBalanzaCsv, setIsAnualDirty, pendingTab,
    setPendingTab, resultadosViewMode, safeActiveTab, handleTabChange,
    deliverableTabForActive
  } = estado;

  if (isError) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-12">
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al generar Estados Financieros"
          description={toFriendlyErrorMessage(error, 'Error desconocido de conexión')}
          actions={
            <Button
              variant="primary"
              onClick={() => void refetch()}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Reintentar cálculo
            </Button>
          }
        />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <SectionCard as="div" className="p-10! text-center">
        <div
          role="status"
          aria-live="polite"
          aria-busy="true"
          className="text-xs text-slate-600 flex items-center justify-center gap-2"
        >
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
          <span>Calculando estados financieros y balanza de comprobación...</span>
        </div>
      </SectionCard>
    );
  }

  const mesNombre = MESES_SAT.find(m => m.periodo === data.periodo)?.nombre || 'Octubre';
  return (
    <div className="space-y-4">
      {/* Encabezado de Reportes y Navegación entre Pestañas */}
      <ReportesHeaderBar
        company={data.company}
        mesNombre={mesNombre}
        ejercicio={data.ejercicio}
        periodo={data.periodo}
        activeTab={safeActiveTab}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
        isResultados12Col={safeActiveTab === 'RESULTADOS' && resultadosViewMode === '12COL'}
        onTabChange={handleTabChange}
        onOpenDeliverables={() => openDeliverables(deliverableTabForActive)}
        onExportCsv={handleExportBalanzaCsv}
      />

      {pendingTab && (
        <div className="no-print">
          <InlineConfirm
            tone="warning"
            message="Tienes cambios sin guardar en Declaración Anual. ¿Deseas salir sin guardar?"
            confirmLabel="Salir sin guardar"
            cancelLabel="Seguir editando"
            ariaLabel="Confirmar cambio de pestaña con cambios sin guardar en Declaración Anual"
            className="w-full justify-between"
            onConfirm={() => {
              const target = pendingTab;
              setPendingTab(null);
              setIsAnualDirty(false);
              setActiveTab(target);
            }}
            onCancel={() => setPendingTab(null)}
          />
        </div>
      )}

      {safeActiveTab === 'ENTREGABLES' && <FiscalDossier companyId={data.company.id} year={data.ejercicio} period={data.periodo} />}
      <InformesContables {...estado} mesNombre={mesNombre} />
    </div>
  );
}
