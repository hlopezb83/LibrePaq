import { RefreshCw } from 'lucide-react';
import { AlertBanner, Button } from '../components/ui';
import { AjustesDirectorioTab } from './ajustes/AjustesDirectorioTab';
import { AjustesEmpresaTab } from './ajustes/AjustesEmpresaTab';
import { AjustesEfirmaTab } from './ajustes/AjustesEfirmaTab';
import { AjustesEquipoTab } from './ajustes/AjustesEquipoTab';
import { AjustesFiscalTab } from './ajustes/AjustesFiscalTab';
import { AjustesRespaldosTab } from './ajustes/AjustesRespaldosTab';
import { AjustesAtajosTab } from './ajustes/AjustesAtajosTab';
import { AjustesIntegraciones } from './ajustes/AjustesIntegraciones';
import type { useAjustesDelDespacho } from './AjustesView';

export function OpcionesDeEmpresa(estado: ReturnType<typeof useAjustesDelDespacho>) {
  const {
    s, setActiveTab, activeCompany, companies, manageIntegrations, activeTab
  } = estado;
  return (
    <>
      {activeTab === 'directorio' && (
        <AjustesDirectorioTab
          companies={companies}
          activeCompany={activeCompany}
          setActiveCompanyId={s.setActiveCompanyId}
          deleteCompanyMutation={s.deleteCompanyMutation}
          confirmDeleteCompany={s.confirmDeleteCompany}
          setConfirmDeleteCompany={s.setConfirmDeleteCompany}
          onConfigureFicha={() => setActiveTab('empresa')}
          onOpenEfirma={() => setActiveTab('efirma')}
          canDeleteCompany={s.canDeleteOrRestore}
          canCreateCompany={!s.isReadOnlySupportMode && !s.isReadOnlyClient && (!s.effectiveCompanyRole || s.effectiveCompanyRole === 'SOCIO' || s.effectiveCompanyRole === 'OWNER')}
          canViewDespachoMonitor={
            !s.isReadOnlyClient &&
            (s.effectiveCompanyRole === 'OWNER' ||
              s.effectiveCompanyRole === 'SOCIO' ||
              s.effectiveCompanyRole === 'CONTADOR')
          }
          toast={s.toast}
        />
      )}

      {activeTab === 'empresa' && activeCompany && (
        <AjustesEmpresaTab
          activeCompany={activeCompany}
          compName={s.compName}
          setCompName={s.setCompName}
          compRfc={s.compRfc}
          setCompRfc={s.setCompRfc}
          compRegimen={s.compRegimen}
          setCompRegimen={s.setCompRegimen}
          compCp={s.compCp}
          setCompCp={s.setCompCp}
          compMask={s.compMask}
          isRfcValid={s.isRfcValid}
          isCpValid={s.isCpValid}
          isCompanyDirty={s.isCompanyDirty}
          onResetCompany={s.resetCompanyForm}
          rfcModulo11={s.rfcModulo11}
          updateCompanyMutation={s.updateCompanyMutation}
          periodLock={s.periodLock}
          togglePeriodLockMutation={s.togglePeriodLockMutation}
          isReadOnly={!s.canEditFiscalConfig}
          canEditRules={!s.isReadOnlySupportMode && !s.isReadOnlyClient}
        />
      )}

      {activeTab === 'efirma' && activeCompany && (
        <AjustesEfirmaTab
          activeCompany={activeCompany}
          fielStatus={s.fielStatus}
          isLoadingFiel={s.isLoadingFiel}
          isErrorFiel={s.isErrorFiel}
          soapRequests={s.soapRequests}
          isUploadingFiel={s.isUploadingFiel}
          handleGenerateTestFiel={s.handleGenerateTestFiel}
          handleUploadFiel={s.handleUploadFiel}
          cerFile={s.cerFile}
          setCerFile={s.setCerFile}
          keyFile={s.keyFile}
          setKeyFile={s.setKeyFile}
          fielPass={s.fielPass}
          setFielPass={s.setFielPass}
          showFielPass={s.showFielPass}
          setShowFielPass={s.setShowFielPass}
          isReadOnly={!s.canEditFiscalConfig}
        />
      )}

      {activeTab === 'fiscal' && activeCompany && (
        <div className="space-y-4">
          {s.isErrorFiscalWp && (
            <AlertBanner
              tone="danger"
              action={
                <Button
                  variant="danger-outline"
                  size="sm"
                  onClick={() => void s.refetchFiscalWp()}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Reintentar
                </Button>
              }
            >
              No se pudieron cargar los parámetros fiscales actuales del periodo. Reintenta antes de guardar para evitar sobrescribir datos.
            </AlertBanner>
          )}
          <AjustesFiscalTab
            currentYear={s.currentYear}
            currentPeriod={s.currentPeriod}
            coefUtilidad={s.coefUtilidad}
            setCoefUtilidad={s.setCoefUtilidad}
            tcDof={s.tcDof}
            setTcDof={s.setTcDof}
            perdidasAnt={s.perdidasAnt}
            setPerdidasAnt={s.setPerdidasAnt}
            pagosAnt={s.pagosAnt}
            setPagosAnt={s.setPagosAnt}
            saldoIvaAnt={s.saldoIvaAnt}
            setSaldoIvaAnt={s.setSaldoIvaAnt}
            ptuPagada={s.ptuPagada}
            setPtuPagada={s.setPtuPagada}
            regimenFiscal={activeCompany.regimenFiscal}
            rfc={activeCompany.rfc}
            isFiscalDirty={s.isFiscalDirty}
            canSaveFiscalParams={s.canSaveFiscalParams}
            onResetFiscal={s.resetFiscalForm}
            saveFiscalParamsMutation={s.saveFiscalParamsMutation}
            fiscalWp={s.fiscalWp}
            isLoadingFiscalWp={s.isLoadingFiscalWp}
            isErrorFiscalWp={s.isErrorFiscalWp}
            isReadOnly={!s.canEditFiscalConfig || s.isErrorFiscalWp}
          />
        </div>
      )}

      {activeTab === 'respaldos' && activeCompany && (
        <AjustesRespaldosTab
          activeCompany={activeCompany}
          accountsList={s.accountsList}
          polizasData={s.polizasData}
          cfdisList={s.cfdisList}
          isLoadingMetrics={s.isLoadingMetrics}
          isErrorMetrics={s.isErrorMetrics}
          refetchMetrics={s.refetchMetrics}
          isExportingBackup={s.isExportingBackup}
          isRestoringBackup={s.isRestoringBackup}
          isImportingCsv={s.isImportingCsv}
          pendingRestore={s.pendingRestore}
          confirmRestoreBackup={s.confirmRestoreBackup}
          cancelRestoreBackup={s.cancelRestoreBackup}
          handleExportBackup={s.handleExportBackup}
          handleRestoreBackupFile={s.handleRestoreBackupFile}
          handleImportCsvCatalog={s.handleImportCsvCatalog}
          restoreInputRef={s.restoreInputRef}
          csvCatalogInputRef={s.csvCatalogInputRef}
          canRestoreBackup={s.canDeleteOrRestore}
          canImportCsv={s.canEditFiscalConfig}
        />
      )}

      {activeTab === 'integraciones' && manageIntegrations && activeCompany && (
        <AjustesIntegraciones key={activeCompany.id} company={activeCompany} />
      )}

      {activeTab === 'atajos' && <AjustesAtajosTab />}

      {activeTab === 'equipo' && (
        <AjustesEquipoTab
          activeCompany={activeCompany}
          companies={companies}
          toast={s.toast}
        />
      )}
    </>
  );
}
