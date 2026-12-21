import { useCompany } from '../context/CompanyContext';
import { DashboardHeaderBar } from './dashboard/DashboardHeaderBar';
import { DashboardClientPortalSection } from './dashboard/DashboardClientPortalSection';
import { DashboardAuditBar } from './dashboard/DashboardAuditBar';
import { DashboardKpisGrid } from './dashboard/DashboardKpisGrid';
import { DashboardOnboardingBanner } from './dashboard/DashboardOnboardingBanner';
import { DashboardClosingCycle } from './dashboard/DashboardClosingCycle';
import { DashboardAddAutomationSection } from './dashboard/DashboardAddAutomationSection';
import { DashboardTrendSection } from './dashboard/DashboardTrendSection';
import { DashboardRecentPolizasTable } from './dashboard/DashboardRecentPolizasTable';
import { DashboardTieoutCard } from './dashboard/DashboardTieoutCard';
import { useDashboardManager } from './dashboard/useDashboardManager';

type Panel = ReturnType<typeof useDashboardManager>;
export function TableroFinanciero({manager, derived}: {manager: Panel; derived: NonNullable<Panel['derived']>}) {
  const { isReadOnlyClient, isRoleResolving } = useCompany();
  const {
    activeCompanyId,
    updatePeriod,
    openDeliverables,
    handleOpenLedgerByCode,
    accountsCount,
    bankRec,
    isBankRecLoading,
    isBankRecError,
    isPeriodLocked,
    isReadOnly,
    trialBalanceSummary,
    autoPolizaMutation,
    batchAutoPolizaMutation,
  } = manager;

  const {
    company,
    kpis,
    monthlyTrend,
    recentPolizas,
    pendingCfdis,
    mesActualNombre,
    maxBar,
    proporcionGastoIngreso,
    margenOperativo,
    razonCoberturaBancos,
    isBankReconciled,
    isTrialBalanced,
    closingChecks,
    completedChecks,
    efosSummary
  } = derived;

  return (
    <div className="space-y-4">
      {/* Encabezado ejecutivo */}
      <DashboardHeaderBar
        company={company}
        mesActualNombre={mesActualNombre}
        cfdisPendientesCount={kpis.cfdisPendientesContabilizar}
        efosAlertCount={efosSummary.efosCount}
        isPeriodLocked={isPeriodLocked}
        isReadOnly={isReadOnly && !isRoleResolving}
        isReadOnlyClient={isReadOnlyClient && !isRoleResolving}
        onOpenDeliverables={() => openDeliverables('DOSSIER')}
      />

      {isReadOnlyClient ? (
        <>
          <DashboardClientPortalSection
            kpis={kpis}
            mesActualNombre={mesActualNombre}
            proporcionGastoIngreso={proporcionGastoIngreso}
            margenOperativo={margenOperativo}
            razonCoberturaBancos={razonCoberturaBancos}
            onOpenDeliverables={() => openDeliverables('DOSSIER')}
          />
          <DashboardTrendSection
            companyYear={company.currentYear}
            currentPeriod={company.currentPeriod}
            monthlyTrend={monthlyTrend}
            unavailable={derived.trendUnavailable}
            onRetry={manager.refetch}
            maxBar={maxBar}
            onUpdatePeriod={updatePeriod}
          />
        </>
      ) : (
        <>
          {/* Ruta de Arranque Guiada para nuevas empresas sin operaciones */}
          <DashboardOnboardingBanner
            companyName={company.name}
            companyRfc={company.rfc}
            regimenFiscal={company.regimenFiscal}
            mesActualNombre={mesActualNombre}
            companyYear={company.currentYear}
            totalPolizasPeriodo={kpis.totalPolizasPeriodo}
            ingresosPeriodo={kpis.ingresosPeriodo}
            accountsCount={accountsCount}
            pendingCfdisCount={kpis.cfdisPendientesContabilizar}
            isPeriodLocked={isPeriodLocked}
            isReadOnly={isReadOnly}
          />

          {/* Tarjetas de KPIs Principales y Posición Financiera (visible arriba del pliegue a 1280×800) */}
          <DashboardKpisGrid
            kpis={kpis}
            mesActualNombre={mesActualNombre}
            activeCompanyId={activeCompanyId}
            proporcionGastoIngreso={proporcionGastoIngreso}
            margenOperativo={margenOperativo}
            razonCoberturaBancos={razonCoberturaBancos}
            onOpenLedger={handleOpenLedgerByCode}
          />

          {/* Centro de Acciones Rápidas y Auditoría de Pendientes */}
          <DashboardAuditBar
            mesActualNombre={mesActualNombre}
            companyYear={company.currentYear}
            kpis={kpis}
            isBankReconciled={isBankReconciled}
            bankRec={bankRec}
            isBankRecLoading={isBankRecLoading}
            isBankRecError={isBankRecError}
            isTrialBalanced={isTrialBalanced}
            trialBalanceSummary={trialBalanceSummary}
            pendingCfdis={pendingCfdis}
            efosSummary={efosSummary}
            isBatchAutoPolizaPending={batchAutoPolizaMutation.isPending}
            isSingleAutoPolizaPending={autoPolizaMutation.isPending}
            onBatchAutoPoliza={(ids) => batchAutoPolizaMutation.mutate(ids)}
            isPeriodLocked={isPeriodLocked}
            isReadOnly={isReadOnly}
          />

          {/* Ciclo Contable Mensual del Despacho (5 Etapas de Negocio) */}
          <DashboardClosingCycle
            mesActualNombre={mesActualNombre}
            companyYear={company.currentYear}
            closingChecks={closingChecks}
            completedChecks={completedChecks}
            hasActivity={kpis.totalPolizasPeriodo > 0 || kpis.cfdisTotalesPeriodo > 0}
            onOpenDeliverables={() => openDeliverables()}
          />

          {/* Amarre Integral 3-Vías (SAT ADD ↔ Contabilidad ↔ DIOT) */}
          <DashboardTieoutCard company={company} mesActualNombre={mesActualNombre} />

          {/* Automatización ADD en 1 clic + Gráfica de Tendencia */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <DashboardAddAutomationSection
              pendingCfdis={pendingCfdis}
              cfdisPendientesContabilizar={kpis.cfdisPendientesContabilizar}
              cfdisTotalesPeriodo={kpis.cfdisTotalesPeriodo}
              isBatchPending={batchAutoPolizaMutation.isPending}
              onBatchAutoPoliza={(ids) => batchAutoPolizaMutation.mutate(ids)}
              isSinglePending={autoPolizaMutation.isPending}
              pendingCfdiId={autoPolizaMutation.isPending ? autoPolizaMutation.variables : null}
              onSingleAutoPoliza={(id) => autoPolizaMutation.mutate(id)}
              isPeriodLocked={isPeriodLocked}
              isReadOnly={isReadOnly}
            />

            <DashboardTrendSection
              companyYear={company.currentYear}
              currentPeriod={company.currentPeriod}
              monthlyTrend={monthlyTrend}
              unavailable={derived.trendUnavailable}
              onRetry={manager.refetch}
              maxBar={maxBar}
              onUpdatePeriod={updatePeriod}
            />
          </div>

          {/* Últimas Pólizas Contables del Periodo */}
          <DashboardRecentPolizasTable
            totalPolizasPeriodo={kpis.totalPolizasPeriodo}
            recentPolizas={recentPolizas}
            isPeriodLocked={isPeriodLocked}
            isReadOnly={isReadOnly}
          />
        </>
      )}
    </div>
  );
}
