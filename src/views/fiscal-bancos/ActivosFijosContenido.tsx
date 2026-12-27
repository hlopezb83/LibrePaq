import { AlertCircle, RefreshCw } from 'lucide-react';
import { AlertBanner, Button, EmptyState, KpiCard, LoadingState, SectionCard } from '../../components/ui';
import { formatCurrency, getDefaultDateForPeriod } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { ActivosFijosBajaModal } from './ActivosFijosBajaModal';
import { ActivosFijosForm } from './ActivosFijosForm';
import { ActivosFijosTable } from './ActivosFijosTable';
import { InpcCatalogModal } from './InpcCatalogModal';
import type { usePanelActivosFijos } from './ActivosFijosTab';
import { ActivosFijosAcciones } from './ActivosFijosAcciones';
import { c194 } from '../../components/ui/cls';

export function ActivosFijosContenido(estado: ReturnType<typeof usePanelActivosFijos>) {
  const {
    companyId, year, accounts, isPeriodLocked, activeCompany, canManageFiscalConfig,
    isReadOnly, isWriteLocked, lockTitle, formLock, fa, depMensual
  } = estado;

  return (
    <div className="space-y-5">
      {fa.isErrorAssets ? (
        <div role="alert" className={c194}>
          <EmptyState
            variant="card"
            tone="red"
            icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
            title="Error al cargar los activos fijos"
            description={toFriendlyErrorMessage(fa.errorAssets, 'Error de conexión con el servidor contable.')}
            actions={
              <Button
                variant="primary"
                onClick={() => void fa.refetchAssets()}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                Reintentar
              </Button>
            }
          />
        </div>
      ) : fa.loadingAssets || !fa.fixedAssetsData ? (
        <LoadingState title="Calculando depreciación mensual contable y actualización fiscal con INPC..." />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <KpiCard
              label="Monto Original de la Inversión (MOI Total)"
              value={formatCurrency(fa.fixedAssetsData.totals.totalMoi)}
              hint={`${fa.fixedAssetsData.assets.length} activos fijos (corte P${String(fa.activePeriod).padStart(2, '0')}/${year})`}
            />
            <KpiCard
              label="Depreciación Contable del Mes (NIF C-6)"
              value={formatCurrency(depMensual)}
              valueClassName="text-blue-800"
              hint="Cargo a 601-01-006 / Abono a 171-01-001"
            />
            <KpiCard
              label="Deducción de Inversión Actualizada (Art. 31 LISR INPC)"
              value={formatCurrency(fa.fixedAssetsData.totals.totalDepreciacionMensualFiscal)}
              valueClassName="text-emerald-800"
              hint="Con Factor de Actualización INPC a 4 decimales"
            />
          </div>

          {fa.resicoCapResult?.exceeded && fa.resicoCapResult.warningMessage && (
            <AlertBanner tone="warning" title="Tope anual RESICO PM ($3,000,000.00 MXN — Art. 209 LISR) excedido">
              {fa.resicoCapResult.warningMessage}
            </AlertBanner>
          )}

          <SectionCard as="div" bodyClassName="space-y-4">
            <ActivosFijosAcciones estado={estado} fixedAssetsData={fa.fixedAssetsData} />

            <ActivosFijosForm
              isEditing={Boolean(fa.editingAssetId)}
              isWriteLocked={isWriteLocked}
              lockTitle={lockTitle}
              isPending={fa.createAssetMutation.isPending || fa.updateAssetMutation.isPending}
              assetCode={fa.assetCode}
              setAssetCode={fa.setAssetCode}
              assetName={fa.assetName}
              setAssetName={fa.setAssetName}
              assetDate={fa.assetDate}
              handleDateChange={fa.handleDateChange}
              assetCat={fa.assetCat}
              setAssetCat={fa.setAssetCat}
              vehicleCapType={fa.vehicleCapType}
              setVehicleCapType={fa.setVehicleCapType}
              assetRate={fa.assetRate}
              setAssetRate={fa.setAssetRate}
              regimenFiscal={activeCompany?.regimenFiscal}
              rfc={activeCompany?.rfc}
              assetMoi={fa.assetMoi}
              setAssetMoi={fa.setAssetMoi}
              mesesDepreciadosPrevios={fa.mesesDepreciadosPrevios}
              setMesesDepreciadosPrevios={fa.setMesesDepreciadosPrevios}
              assetStatus={fa.assetStatus}
              setAssetStatus={fa.setAssetStatus}
              assetInpcAdq={fa.assetInpcAdq}
              setAssetInpcAdq={fa.setAssetInpcAdq}
              assetInpcUso={fa.assetInpcUso}
              setAssetInpcUso={fa.setAssetInpcUso}
              onSubmit={() => {
                if (isWriteLocked || fa.createAssetMutation.isPending || fa.updateAssetMutation.isPending || !formLock.tryAcquire()) return;
                if (fa.editingAssetId) fa.updateAssetMutation.mutate();
                else fa.createAssetMutation.mutate();
              }}
              onCancelEdit={fa.cancelEditAsset}
            />

            <ActivosFijosTable
              assets={fa.fixedAssetsData.assets}
              isPeriodLocked={isPeriodLocked}
              isReadOnlyClient={isReadOnly}
              onEditAsset={fa.startEditAsset}
              onRetireAsset={(asset) => fa.setBajaModalAsset(asset)}
              onDeleteAsset={(id, options) => fa.deleteAssetMutation.mutate(id, options)}
              isDeleting={fa.deleteAssetMutation.isPending || fa.retireAssetMutation.isPending}
            />
          </SectionCard>

          <ActivosFijosBajaModal
            asset={fa.bajaModalAsset}
            defaultDate={getDefaultDateForPeriod(year, fa.activePeriod)}
            accounts={accounts}
            isSubmitting={fa.retireAssetMutation.isPending}
            onClose={() => fa.setBajaModalAsset(null)}
            onConfirm={(payload) => fa.retireAssetMutation.mutate(payload)}
          />

          <InpcCatalogModal
            isOpen={fa.isInpcModalOpen}
            onClose={() => fa.setIsInpcModalOpen(false)}
            activeYear={year}
            companyId={companyId}
            isReadOnly={isReadOnly}
            canManageFiscalConfig={canManageFiscalConfig}
          />
        </>
      )}
    </div>
  );
}
