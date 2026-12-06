import { useEffect } from 'react';
import { AlertCircle, Boxes, Calculator, CheckCircle2, RefreshCw, RotateCcw, Save } from 'lucide-react';
import { AlertBanner, Button, EmptyState, FormField, Input, KpiCard, LoadingState, SectionCard, Select, StatusBadge } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { sanitizeDecimalInput } from '../../lib/decimal-input';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AccountWithBalance } from '../../shared/types';
import type { InventoryMethod } from '../../shared/types/cost-of-sales.types';
import { InventarioCostoPolizaPreview } from './InventarioCostoPolizaPreview';
import { parseNonNeg, useInventarioCosto } from './useInventarioCosto';

export interface InventarioCostoTabProps {
  companyId?: string;
  year?: number;
  period?: number;
  accounts?: AccountWithBalance[];
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onFeedback?: (msg: string, type?: 'success' | 'error') => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function InventarioCostoTab({
  companyId,
  year,
  period,
  accounts: accountsProp,
  isPeriodLocked = false,
  isReadOnlyClient: isReadOnlyClientProp = false,
  onFeedback,
  onDirtyChange
}: InventarioCostoTabProps) {
  const { activeCompanyId, activeCompany, isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const isLocked = isPeriodLocked || isReadOnly;
  const lockReason = isPeriodLocked ? 'Periodo fiscal bloqueado ante el SAT' : isReadOnly ? 'Modo solo lectura' : null;
  const toast = useToast();
  const saveLock = useSubmitLock();
  const polizaLock = useSubmitLock();

  const targetCompanyId = companyId ?? activeCompanyId;
  const targetYear = year ?? activeCompany?.currentYear ?? 2026;
  const targetPeriod = period ?? activeCompany?.currentPeriod ?? 10;
  const periodLabel = `P${String(targetPeriod).padStart(2, '0')}/${targetYear}`;

  const notify = (msg: string, type: 'success' | 'error' = 'success') => {
    if (onFeedback) onFeedback(msg, type);
    else if (type === 'error') toast.error(msg);
    else toast.success(msg);
  };

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    method,
    handleMethodChange,
    initialInput,
    setInitialInput,
    purchasesInput,
    setPurchasesInput,
    finalInput,
    setFinalInput,
    isDirty,
    setIsDirty,
    confirmPoliza,
    setConfirmPoliza,
    purchasesFromBalance,
    hasOverride,
    liveCost,
    exceedsAvailable,
    hasAnalyticalAdjustment,
    polizaPlan,
    polizaError,
    saveMutation,
    createPolizaMutation
  } = useInventarioCosto({
    targetCompanyId,
    targetYear,
    targetPeriod,
    periodLabel,
    accountsProp,
    isLocked,
    notify
  });

  useEffect(() => {
    if (!saveMutation.isPending) saveLock.release();
  }, [saveMutation.isPending, saveLock]);

  useEffect(() => {
    if (!createPolizaMutation.isPending) polizaLock.release();
  }, [createPolizaMutation.isPending, polizaLock]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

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

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <FormField
            label="Método de Registro"
            htmlFor="inv-method"
            hint={
              method === 'PERPETUO'
                ? 'Las compras entran a Almacén (115); la póliza carga Costo de Ventas (501) con abono a 115.'
                : 'Traspasa Inv. Inicial y reconoce Inv. Final entre 115 y 501 sin duplicar compras.'
            }
          >
            <Select
              id="inv-method"
              value={method}
              disabled={isLocked}
              onChange={(e) => handleMethodChange(e.target.value as InventoryMethod)}
              className="font-semibold"
            >
              <option value="ANALITICO">Analítico / Pormenorizado</option>
              <option value="PERPETUO">Inventarios Perpetuos</option>
            </Select>
          </FormField>

          <FormField label="Inventario Inicial ($)" htmlFor="inv-initial">
            <Input
              id="inv-initial"
              type="text"
              inputMode="decimal"
              disabled={isLocked}
              value={initialInput}
              onChange={(e) => { setInitialInput(sanitizeDecimalInput(e.target.value, 4)); setIsDirty(true); setConfirmPoliza(false); }}
              onBlur={() => setInitialInput(fromCents(toCents(parseNonNeg(initialInput))).toFixed(2))}
              className="font-mono tabular-nums text-right"
            />
          </FormField>

          <FormField
            label={method === 'PERPETUO' ? 'Entradas Almacén ($)' : 'Compras Netas ($)'}
            htmlFor="inv-purchases"
            labelExtra={
              hasOverride ? (
                <button
                  type="button"
                  disabled={isLocked}
                  title={lockReason ?? `Restaurar ${method === 'PERPETUO' ? 'entradas de almacén' : 'compras netas'} desde la balanza`}
                  onClick={() => { setPurchasesInput(''); setIsDirty(true); setConfirmPoliza(false); }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" /> Balanza ({formatCurrency(purchasesFromBalance)})
                </button>
              ) : undefined
            }
          >
            <Input
              id="inv-purchases"
              type="text"
              inputMode="decimal"
              disabled={isLocked}
              placeholder={`Balanza: ${formatCurrency(purchasesFromBalance)}`}
              value={purchasesInput}
              onChange={(e) => { setPurchasesInput(sanitizeDecimalInput(e.target.value, 4)); setIsDirty(true); setConfirmPoliza(false); }}
              onBlur={() => { if (purchasesInput.trim()) setPurchasesInput(fromCents(toCents(parseNonNeg(purchasesInput))).toFixed(2)); }}
              className="font-mono tabular-nums text-right"
            />
          </FormField>

          <FormField label="Inventario Final ($)" htmlFor="inv-final">
            <Input
              id="inv-final"
              type="text"
              inputMode="decimal"
              disabled={isLocked}
              value={finalInput}
              onChange={(e) => { setFinalInput(sanitizeDecimalInput(e.target.value, 4)); setIsDirty(true); setConfirmPoliza(false); }}
              onBlur={() => setFinalInput(fromCents(toCents(parseNonNeg(finalInput))).toFixed(2))}
              className="font-mono tabular-nums text-right"
            />
          </FormField>
        </div>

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
            disabled={isLocked || exceedsAvailable}
            title={exceedsAvailable ? 'El inventario final no puede superar la mercancía disponible' : saveTitle}
            onClick={() => {
              if (isLocked || exceedsAvailable || saveMutation.isPending || !saveLock.tryAcquire()) return;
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
