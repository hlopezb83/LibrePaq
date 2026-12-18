import { AlertCircle, Boxes, Calculator, CheckCircle2, RefreshCw, Save } from 'lucide-react';
import { AlertBanner, Button, EmptyState, KpiCard, LoadingState, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { toCents } from '../../shared/engine/invariants-and-math';
import { InventarioCostoPolizaPreview } from './InventarioCostoPolizaPreview';
import type { usePanelInventario } from './InventarioCostoTab';
import { InventarioCostoCaptura } from './InventarioCostoCaptura';

export function InventarioCostoContenido(estado: ReturnType<typeof usePanelInventario>) {
  const {
    isLocked, lockReason, saveLock, polizaLock, periodLabel, data, isLoading, isError, error,
    refetch, method, isDirty, confirmPoliza, setConfirmPoliza, hasOverride, liveCost,
    exceedsAvailable, hasAnalyticalAdjustment, polizaPlan, polizaError, saveMutation,
    createPolizaMutation
  } = estado;

  if (isError) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-8">
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al cargar Inventarios y Costo de Ventas"
          description={toFriendlyErrorMessage(error, 'Error de conexión.')}
          actions={
            <Button variant="primary" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>
              Reintentar
            </Button>
          }
        />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <LoadingState title={`Calculando inventarios y compras netas de la balanza ${periodLabel}...`} />
    );
  }

  const saveTitle = lockReason ?? 'Guardar cálculo de inventario del periodo';
  const polizaTitle = lockReason
    ?? (exceedsAvailable
      ? 'El inventario final no puede superar la mercancía disponible'
      : !polizaPlan
        ? (toCents(liveCost.costOfSales) <= 0 && !hasAnalyticalAdjustment
          ? 'El costo de ventas debe ser mayor a $0.00 para generar póliza'
          : polizaError ?? 'No hay cuentas contables disponibles para generar póliza')
        : 'Registrar póliza de diario de costo de ventas');

  const handlePolizaClick = () => {
    if (!polizaPlan || isLocked || exceedsAvailable || confirmPoliza) return;
    setConfirmPoliza(true);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Inventario Inicial" value={formatCurrency(liveCost.initialInventory)} />
        <KpiCard
          label={`${method === 'PERPETUO' ? 'Entradas Almacén' : 'Compras Netas'} (${hasOverride ? 'Manual' : method === 'PERPETUO' ? 'Balanza 115' : 'Balanza 501'})`}
          value={formatCurrency(liveCost.purchasesPeriod)}
          valueClassName="text-blue-800"
        />
        <KpiCard label="Inventario Final" value={formatCurrency(liveCost.finalInventory)} />
        <KpiCard
          tone="emerald"
          label={`Costo de Ventas del Mes (${periodLabel})`}
          value={formatCurrency(liveCost.costOfSales)}
          valueClassName="text-emerald-900"
        />
      </div>

      <SectionCard
        as="div"
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>Control de Inventarios y Costo de lo Vendido (Art. 39 LISR)</span>
            {isDirty && <StatusBadge tone="amber">Cambios sin guardar</StatusBadge>}
          </span>
        }
        subtitle={`Fórmula: Inv. Inicial + ${method === 'PERPETUO' ? 'Entradas Almacén' : 'Compras Netas'} − Inv. Final = Costo de Ventas`}
        icon={<Boxes className="w-5 h-5" aria-hidden="true" />}
        actions={
          data.polizaId ? (
            <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>
              Póliza vinculada
            </StatusBadge>
          ) : undefined
        }
        headerClassName="border-b border-slate-200 pb-3"
        bodyClassName="space-y-4"
      >

        {data.polizaId && <p role="status">El inventario tiene una póliza vinculada. Revisa y elimina la póliza antes de modificar el inventario.</p>}
        <InventarioCostoCaptura estado={{ ...estado, isLocked: isLocked || Boolean(data.polizaId) }} />

        <InventarioCostoPolizaPreview
          liveCost={liveCost}
          exceedsAvailable={exceedsAvailable}
          polizaPlan={polizaPlan}
          hasExistingPoliza={Boolean(data.polizaId)}
          confirmPoliza={confirmPoliza}
          isLocked={isLocked}
          lockReason={lockReason}
          isSubmitting={createPolizaMutation.isPending}
          onCancelConfirm={() => setConfirmPoliza(false)}
          onConfirmPoliza={() => {
            if (isLocked || exceedsAvailable || createPolizaMutation.isPending || !polizaLock.tryAcquire()) return;
            createPolizaMutation.mutate();
          }}
        />

        {polizaError && <AlertBanner tone="danger" liveMode="alert">{polizaError}</AlertBanner>}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3 pt-1">
          <Button
            variant="secondary"
            loading={saveMutation.isPending}
            disabled={isLocked || Boolean(data.polizaId) || exceedsAvailable}
            title={exceedsAvailable ? 'El inventario final no puede superar la mercancía disponible' : saveTitle}
            onClick={() => {
              if (isLocked || data.polizaId || exceedsAvailable || saveMutation.isPending || !saveLock.tryAcquire()) return;
              saveMutation.mutate();
            }}
            leftIcon={<Save className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {saveMutation.isPending ? 'Guardando...' : 'Guardar Inventario'}
          </Button>
          <Button
            variant="primary"
            loading={createPolizaMutation.isPending}
            disabled={isLocked || !polizaPlan || exceedsAvailable || confirmPoliza || Boolean(data.polizaId)}
            title={data.polizaId ? 'Ya existe una póliza de costo de ventas vinculada en este periodo' : polizaTitle}
            onClick={handlePolizaClick}
            className="max-w-full min-w-0"
            leftIcon={<Calculator className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
          >
            {createPolizaMutation.isPending
              ? 'Registrando...'
              : data.polizaId
                ? 'Póliza de Costo ya Vinculada'
                : 'Registrar Póliza de Costo de Ventas'}
          </Button>
        </div>
      </SectionCard>
    </div>
  );
}
