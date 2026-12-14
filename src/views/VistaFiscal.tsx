import { InlineConfirm } from '../components/ui';
import { FiscalBancosTabBar } from './fiscal-bancos/FiscalBancosTabBar';
import { PadronProveedoresTab } from './fiscal-bancos/PadronProveedoresTab';
import { ActivosFijosTab } from './fiscal-bancos/ActivosFijosTab';
import { PapelDia17Tab } from './fiscal-bancos/PapelDia17Tab';
import { CxcCxpTab } from './fiscal-bancos/CxcCxpTab';
import { NominaImssTab } from './fiscal-bancos/NominaImssTab';
import { InventarioCostoTab } from './fiscal-bancos/InventarioCostoTab';
import type { useVistaFiscal } from './DiotBancosView';
import { BancosYDeclaracion } from './BancosYDeclaracion';

export function VistaFiscal(estado: ReturnType<typeof useVistaFiscal>) {
  const {
    openDeliverables, activeCompanyId, currentYear, currentPeriod, setActiveTab,
    classifySupplierRequest, setClassifySupplierRequest, accounts, isPeriodLocked,
    isPartnerPortal, isReadOnlyClient, setIsActiveTabDirty, pendingTab, setPendingTab,
    safeActiveTab, handleFeedback, handleSelectTab
  } = estado;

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

      <BancosYDeclaracion {...estado} />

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
