import { FiscalDossier } from './fiscal-bancos/FiscalDossier';
import { ReconstruccionEjercicio } from './reconstruccion/ReconstruccionEjercicio';
import { PermisosApertura } from './reconstruccion/PermisosApertura';
import { AperturaEjercicio } from './reconstruccion/AperturaEjercicio';
import { MESES_SAT } from '../shared/sat-constants';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { Button, EmptyState, InlineConfirm, SectionCard } from '../components/ui';
import { toFriendlyErrorMessage } from '../lib/friendly-error';
import { formatCurrency } from '../lib/formatters';
import { canReadExerciseReports } from '../lib/rebuild-year';
import { ReportesHeaderBar } from './reportes/ReportesHeaderBar';
import { DescargaSimulacion, resumenSimulado } from './reportes/DescargaSimulacion';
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
        {!isReadOnlyClient && safeActiveTab !== 'ENTREGABLES' && canReadExerciseReports() && (
          <Button variant="secondary" onClick={() => handleTabChange('ENTREGABLES')}>Volver al expediente operativo</Button>
        )}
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
  // Los informes operativos incluyen comparativos, segmentos y exportaciones con otras fuentes.
  // En laboratorio sólo se muestra lo que pertenece a esta misma lectura del diario.
  if (data.simulation) {
    if (isReadOnlyClient || !canReadExerciseReports() ||
        (safeActiveTab !== 'BALANZA' && safeActiveTab !== 'RESULTADOS' && safeActiveTab !== 'BALANCE')) {
      return <p role="alert">No está disponible el informe de laboratorio para esta vista.</p>;
    }
    const { simulation, totals } = data;
    const rows = resumenSimulado(data,safeActiveTab);
    return (
      <SectionCard as="section" className="p-4 space-y-4">
        <div role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          <h2 className="font-semibold">Laboratorio · Simulación · {data.company.name} · {mesNombre} {data.ejercicio}</h2>
          <p className="wrap-anywhere">Libro activo {simulation.book} · Generación {simulation.generation}
            {simulation.revision !== undefined && ' · Revisión '+simulation.revision} · Importes en MXN.</p>
          {safeActiveTab === 'RESULTADOS' && <p>Resultados acumulados del ejercicio{data.incomeStatement.isPreCloseP13 && ' antes del cierre'}.</p>}
          <p>El CSV de simulación es solo para revisión. Al activar el libro se bloquean el cierre y el XML oficiales.</p>
        </div>
        <div className="flex flex-wrap gap-2 no-print">
          {([['BALANZA','Balanza'],['RESULTADOS','Resultados'],['BALANCE','Balance general']] as const).map(([tab,label]) => (
            <Button key={tab} variant={safeActiveTab === tab ? 'primary' : 'secondary'} aria-pressed={safeActiveTab === tab}
              onClick={() => handleTabChange(tab)}>{label}</Button>
          ))}
          <Button variant="secondary" onClick={() => void refetch()}>Actualizar libro</Button>
          <Button variant="secondary" onClick={() => handleTabChange('ENTREGABLES')}>Volver al expediente operativo</Button>
          <DescargaSimulacion data={data} tab={safeActiveTab} />
        </div>
        {safeActiveTab === 'BALANZA' ? (
          <div className="overflow-x-auto">
            <table aria-label="Balanza simulada" className="w-full text-sm tabular-nums text-right">
              <thead><tr><th className="text-left">Cuenta</th><th>Saldo inicial</th><th>Cargos</th><th>Abonos</th><th>Saldo final</th></tr></thead>
              <tbody>{data.trialBalance.map(a => (
                <tr className="border-t" key={a.id}>
                  <th scope="row" className="py-2 font-normal text-left">{a.code} · {a.name}</th>
                  {[a.initialBalanceComputed,a.periodCharges,a.periodCredits,a.finalBalance].map((value,i) =>
                    <td key={i} className="pl-2">{formatCurrency(value)}</td>)}
                </tr>
              ))}</tbody>
              <tfoot><tr className="border-t font-semibold"><th scope="row" className="text-left" colSpan={2}>Movimientos del periodo</th>
                <td>{formatCurrency(totals.totalCargos)}</td><td>{formatCurrency(totals.totalAbonos)}</td><td /></tr></tfoot>
            </table>
          </div>
        ) : (
          <dl className="text-sm tabular-nums">
            {rows.map(([label,value]) => <div key={label} className="flex justify-between border-b py-2"><dt>{label}</dt><dd>{formatCurrency(value)}</dd></div>)}
          </dl>
        )}
      </SectionCard>
    );
  }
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

      {safeActiveTab === 'ENTREGABLES' && !isReadOnlyClient && <>
        <FiscalDossier companyId={data.company.id} year={data.ejercicio} period={data.periodo} />
        <PermisosApertura companyId={data.company.id} year={data.ejercicio} period={data.periodo}>
          <AperturaEjercicio companyId={data.company.id} year={data.ejercicio} period={data.periodo}>
            <ReconstruccionEjercicio companyId={data.company.id} year={data.ejercicio} period={data.periodo} />
          </AperturaEjercicio>
        </PermisosApertura>
      </>}
      <InformesContables {...estado} mesNombre={mesNombre} />
    </div>
  );
}
