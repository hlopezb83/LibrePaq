import { useEffect, useState } from 'react';
import { InlineConfirm } from '../components/ui';
import { useUIModal } from '../context/UIModalContext';
import { VALID_DIOT_OPERACIONES } from '../shared/engine/diot-txt';
import type { DiotTipoOperacion } from '../shared/types/fiscal-annual.types';
import {
  FiscalBancosTabBar,
  PARTNER_ALLOWED_FISCAL_TABS,
  type FiscalBancosTabId
} from './fiscal-bancos/FiscalBancosTabBar';
import { ConciliacionBancosTab } from './fiscal-bancos/ConciliacionBancosTab';
import { DiotDeclaracionTab } from './fiscal-bancos/DiotDeclaracionTab';
import { PadronProveedoresTab } from './fiscal-bancos/PadronProveedoresTab';
import { ActivosFijosTab } from './fiscal-bancos/ActivosFijosTab';
import { PapelDia17Tab } from './fiscal-bancos/PapelDia17Tab';
import { CxcCxpTab } from './fiscal-bancos/CxcCxpTab';
import { NominaImssTab } from './fiscal-bancos/NominaImssTab';
import { InventarioCostoTab } from './fiscal-bancos/InventarioCostoTab';
import { useDiotBancosManager } from './fiscal-bancos/useDiotBancosManager';

export function DiotBancosView() {
  const { openLedger, openDeliverables } = useUIModal();
  const {
    activeCompanyId,
    currentYear,
    currentPeriod,
    addBankModalRef,
    csvInputRef,
    toast,
    activeTab,
    setActiveTab,
    classifySupplierRequest,
    setClassifySupplierRequest,
    setSelectedBankId,
    copiedBatch,
    setCopiedBatch,
    bFecha,
    setBFecha,
    bRef,
    setBRef,
    bDesc,
    setBDesc,
    bTipo,
    setBTipo,
    bMonto,
    setBMonto,
    accounts,
    bankAccounts,
    effectiveBankId,
    reconData,
    isLoadingRecon,
    isErrorRecon,
    errorRecon,
    refetchRecon,
    diotData,
    isLoadingDiot,
    isErrorDiot,
    refetchDiot,
    isPeriodLocked,
    isPartnerPortal,
    isReadOnlyClient,
    autoMatchMutation,
    createPolizaFromBankMutation,
    unmatchBankLineMutation,
    addBankLineMutation,
    activeBankLineId,
    isCsvUploading,
    handleCsvFile,
    handleCsvUpload,
    handleDownloadDiotTxt,
    handleExportDiotCsv,
    reconFormula,
    handleAddBankLineSubmit
  } = useDiotBancosManager();

  const [isActiveTabDirty, setIsActiveTabDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<FiscalBancosTabId | null>(null);

  const safeActiveTab: FiscalBancosTabId =
    isPartnerPortal && !PARTNER_ALLOWED_FISCAL_TABS.has(activeTab) ? 'CXC_CXP' : activeTab;

  useEffect(() => {
    setIsActiveTabDirty(false);
    setPendingTab(null);
  }, [activeCompanyId, safeActiveTab]);

  const handleFeedback = (msg: string, type: 'success' | 'error' = 'success') => {
    if (type === 'error') toast.error(msg);
    else toast.success(msg);
  };

  const handleSelectTab = (nextTab: FiscalBancosTabId) => {
    if (isPartnerPortal && !PARTNER_ALLOWED_FISCAL_TABS.has(nextTab)) return;
    if (nextTab === safeActiveTab) return;
    if (isActiveTabDirty) {
      setPendingTab(nextTab);
      return;
    }
    setActiveTab(nextTab);
  };

  return (
    <div className="space-y-4 min-w-0 max-w-full">
      {/* Encabezado del Módulo y Pestañas */}
      <div className="fb-tabbar-shell">
        <FiscalBancosTabBar
          activeTab={safeActiveTab}
          setActiveTab={handleSelectTab}
          isReadOnlyClient={isPartnerPortal}
        />
      </div>

      {pendingTab && (
        <InlineConfirm
          tone="warning"
          ariaLabel="Confirmar cambio de pestaña con cambios sin guardar"
          message="Tienes cambios sin guardar en esta pestaña. ¿Descartarlos y cambiar de pestaña?"
          cancelLabel="Seguir aquí"
          confirmLabel="Cambiar pestaña"
          className="w-full justify-between"
          onCancel={() => setPendingTab(null)}
          onConfirm={() => {
            const target = pendingTab;
            setPendingTab(null);
            setIsActiveTabDirty(false);
            setActiveTab(target);
          }}
        />
      )}

      {/* PESTAÑA 1: CONCILIACIÓN BANCARIA */}
      {!isPartnerPortal && safeActiveTab === 'CONCILIACION' && (
        <div role="tabpanel" id="fb-panel-CONCILIACION" aria-labelledby="fb-tab-CONCILIACION" className="min-w-0 max-w-full">
          <ConciliacionBancosTab
            effectiveBankId={effectiveBankId}
            setSelectedBankId={setSelectedBankId}
            bankAccounts={bankAccounts}
            onOpenLedger={openLedger}
            csvInputRef={csvInputRef}
            onCsvUpload={handleCsvUpload}
            onCsvFile={(file) => handleCsvFile(file)}
            isCsvUploading={isCsvUploading}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient}
            addBankModalRef={addBankModalRef}
            onAutoMatch={() => autoMatchMutation.mutate()}
            isAutoMatchPending={autoMatchMutation.isPending}
            isLoadingRecon={isLoadingRecon}
            isErrorRecon={isErrorRecon}
            errorRecon={errorRecon}
            onRetryRecon={() => void refetchRecon()}
            reconData={reconData}
            reconFormula={reconFormula}
            onCreatePolizaFromBank={(id) => createPolizaFromBankMutation.mutate(id)}
            isCreatePolizaPending={createPolizaFromBankMutation.isPending}
            onUnmatchBankLine={(id) => unmatchBankLineMutation.mutate(id)}
            isUnmatchPending={unmatchBankLineMutation.isPending}
            activeBankLineId={activeBankLineId}
            bFecha={bFecha}
            setBFecha={setBFecha}
            bRef={bRef}
            setBRef={setBRef}
            bDesc={bDesc}
            setBDesc={setBDesc}
            bTipo={bTipo}
            setBTipo={setBTipo}
            bMonto={bMonto}
            setBMonto={setBMonto}
            onAddBankLineSubmit={handleAddBankLineSubmit}
            isAddBankLinePending={addBankLineMutation.isPending}
          />
        </div>
      )}

      {/* PESTAÑA 2: DECLARACIÓN DIOT */}
      {!isPartnerPortal && safeActiveTab === 'DIOT' && (
        <div role="tabpanel" id="fb-panel-DIOT" aria-labelledby="fb-tab-DIOT">
          <DiotDeclaracionTab
            isLoadingDiot={isLoadingDiot}
            diotData={diotData}
            isErrorDiot={isErrorDiot}
            onRetryDiot={() => void refetchDiot()}
            onExportDiotCsv={handleExportDiotCsv}
            onDownloadDiotTxt={handleDownloadDiotTxt}
            copiedBatch={copiedBatch}
            setCopiedBatch={setCopiedBatch}
            onClassifySupplier={(row) => {
              setClassifySupplierRequest({
                rfc: row.rfc,
                nombre: row.nombre,
                tipoTercero: row.tipoTercero === '05' || row.tipoTercero === '15' ? row.tipoTercero : '04',
                tipoOperacion: VALID_DIOT_OPERACIONES.has(row.tipoOperacion as DiotTipoOperacion)
                  ? (row.tipoOperacion as DiotTipoOperacion)
                  : '85'
              });
              setActiveTab('PADRON_RFC');
            }}
          />
        </div>
      )}

      {/* PESTAÑA 3: PADRÓN PROVEEDORES RFC & 69-B */}
      {!isPartnerPortal && safeActiveTab === 'PADRON_RFC' && (
        <div role="tabpanel" id="fb-panel-PADRON_RFC" aria-labelledby="fb-tab-PADRON_RFC">
          <PadronProveedoresTab
            companyId={activeCompanyId}
            accounts={accounts}
            isReadOnlyClient={isReadOnlyClient}
            onFeedback={handleFeedback}
            initialRfcToClassify={classifySupplierRequest}
            onClearInitialClassify={() => setClassifySupplierRequest(null)}
            onDirtyChange={setIsActiveTabDirty}
          />
        </div>
      )}

      {/* PESTAÑA 4: ACTIVOS FIJOS + INPC */}
      {!isPartnerPortal && safeActiveTab === 'ACTIVOS_FIJOS' && (
        <div role="tabpanel" id="fb-panel-ACTIVOS_FIJOS" aria-labelledby="fb-tab-ACTIVOS_FIJOS">
          <ActivosFijosTab
            companyId={activeCompanyId}
            year={currentYear ?? 2026}
            accounts={accounts}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient}
            onFeedback={handleFeedback}
            onDirtyChange={setIsActiveTabDirty}
          />
        </div>
      )}

      {/* PESTAÑA 5: PAPEL DE TRABAJO DÍA 17 */}
      {safeActiveTab === 'PAPEL_DIA_17' && (
        <div role="tabpanel" id="fb-panel-PAPEL_DIA_17" aria-labelledby="fb-tab-PAPEL_DIA_17">
          <PapelDia17Tab
            companyId={activeCompanyId}
            year={currentYear ?? 2026}
            period={currentPeriod ?? 10}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient}
            onFeedback={handleFeedback}
            onDirtyChange={setIsActiveTabDirty}
            onOpenDeliverable={(tab) => openDeliverables(tab)}
          />
        </div>
      )}

      {/* PESTAÑA 6: CXC / CXP (PPD) */}
      {safeActiveTab === 'CXC_CXP' && (
        <div role="tabpanel" id="fb-panel-CXC_CXP" aria-labelledby="fb-tab-CXC_CXP">
          <CxcCxpTab
            activeCompanyId={activeCompanyId}
            currentYear={currentYear}
            currentPeriod={currentPeriod}
            isReadOnlyClient={isReadOnlyClient}
          />
        </div>
      )}

      {/* PESTAÑA 7: AMARRE NÓMINA 1.2, SUA IMSS E ISN ESTATAL */}
      {!isPartnerPortal && safeActiveTab === 'NOMINA_IMSS' && (
        <div role="tabpanel" id="fb-panel-NOMINA_IMSS" aria-labelledby="fb-tab-NOMINA_IMSS">
          <NominaImssTab
            activeCompanyId={activeCompanyId}
            currentYear={currentYear ?? 2026}
            currentPeriod={currentPeriod ?? 10}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient}
            accounts={accounts}
            onFeedback={handleFeedback}
            onDirtyChange={setIsActiveTabDirty}
          />
        </div>
      )}

      {/* PESTAÑA 8: INVENTARIO PERIÓDICO Y COSTO DE VENTAS */}
      {!isPartnerPortal && safeActiveTab === 'INVENTARIO_COSTO' && (
        <div role="tabpanel" id="fb-panel-INVENTARIO_COSTO" aria-labelledby="fb-tab-INVENTARIO_COSTO">
          <InventarioCostoTab
            companyId={activeCompanyId}
            year={currentYear ?? 2026}
            period={currentPeriod ?? 10}
            accounts={accounts}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient}
            onFeedback={handleFeedback}
            onDirtyChange={setIsActiveTabDirty}
          />
        </div>
      )}
    </div>
  );
}
