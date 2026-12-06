import { useEffect, useState } from 'react';
import { AlertCircle, Calculator, Check, CheckCircle2, Copy, FileCheck2, FileText, Loader2, RefreshCw } from 'lucide-react';
import { AlertBanner, Button, EmptyState, InlineConfirm, LoadingState, SectionCard, StatusBadge } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { calculateDia17Deadline } from '../../shared/date-utils';
import { roundArt20Cff } from '../../shared/engine/sat-dyp-formatter';
import { PapelDia17IsrCard, PapelDia17IvaCard, PapelDia17UsdCard } from './PapelDia17Cards';
import { PapelDia17DypDrawer } from './PapelDia17DypDrawer';
import { PapelDia17ParamsForm } from './PapelDia17ParamsForm';
import { PapelDia17SummaryBar } from './PapelDia17SummaryBar';
import { ResicoCashBasisBanner } from './ResicoCashBasisBanner';
import { usePapelDia17 } from './usePapelDia17';

export interface PapelDia17TabProps {
  companyId: string;
  year: number;
  period: number;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
  onDirtyChange?: (dirty: boolean) => void;
  onOpenDeliverable?: (tab: 'DOSSIER' | 'BALANZA' | 'RESULTADOS' | 'BALANCE' | 'DIA17' | 'CONFIG') => void;
}

export function PapelDia17Tab({
  companyId,
  year,
  period,
  isPeriodLocked = false,
  isReadOnlyClient: isReadOnlyClientProp = false,
  onFeedback,
  onDirtyChange,
  onOpenDeliverable
}: PapelDia17TabProps) {
  const { isReadOnlyClient, isReadOnlySupportMode, effectiveCompanyRole } = useCompany();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const canEditFiscalParams =
    !isReadOnlyClient &&
    !isReadOnlySupportMode &&
    !isReadOnlyClientProp &&
    ['OWNER', 'SOCIO', 'CONTADOR'].includes(effectiveCompanyRole ?? '');
  const isWriteLocked = isPeriodLocked || !canEditFiscalParams;
  const lockTitle = isReadOnly
    ? 'Modo solo lectura'
    : !canEditFiscalParams
      ? 'Rol Auxiliar: solo OWNER, SOCIO o CONTADOR pueden editar parámetros fiscales o provisionar impuestos'
      : 'Periodo fiscal bloqueado ante el SAT';
  const unsavedTitle = 'Aplica los cambios con Recalcular antes de continuar';
  const [confirmProvision, setConfirmProvision] = useState(false);
  const [showAllEfos, setShowAllEfos] = useState(false);
  const provisionLock = useSubmitLock();
  const saveLock = useSubmitLock();

  useEffect(() => {
    setConfirmProvision(false);
    setShowAllEfos(false);
  }, [companyId, year, period]);

  const {
    workpaper,
    loadingWp,
    isErrorWp,
    errorWp,
    refetchWp,
    draftParams,
    updateDraftField,
    normalizeDraftField,
    hasUnsavedParams,
    coefError,
    tcUsdError,
    hasValidationError,
    existingProvisionPoliza,
    existingExchangePoliza,
    unpostedPaidCfdisCount, lossSync, applySuggestedLosses, resetTaxParams,
    copiedSatDyp,
    handleCopySatDyp,
    saveTaxParamsMutation,
    genTaxProvisionMutation,
    genExchangePolizaMutation
  } = usePapelDia17({ companyId, year, period, isPeriodLocked, isReadOnlyClient: !canEditFiscalParams, onFeedback });

  useEffect(() => {
    onDirtyChange?.(hasUnsavedParams);
    return () => onDirtyChange?.(false);
  }, [hasUnsavedParams, onDirtyChange]);

  useEffect(() => {
    if (!genTaxProvisionMutation.isPending) provisionLock.release();
  }, [genTaxProvisionMutation.isPending, provisionLock]);

  useEffect(() => {
    if (!saveTaxParamsMutation.isPending) saveLock.release();
  }, [saveTaxParamsMutation.isPending, saveLock]);

  if (isErrorWp) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-12">
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al calcular Papel de Trabajo Día 17"
          description={toFriendlyErrorMessage(errorWp, 'Error de conexión')}
          actions={
            <Button
              variant="primary"
              onClick={() => void refetchWp()}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Reintentar cálculo
            </Button>
          }
        />
      </div>
    );
  }

  if (loadingWp || !workpaper) {
    return (
      <LoadingState title="Calculando Papel de Trabajo Fiscal Día 17 (ISR Provisional + IVA Definitivo + Fluctuación Cambiaria)..." />
    );
  }

  const cap = workpaper.resumenLineaCapturaSat;
  const isResico = workpaper.isrProvisional.esResico;
  const isPersonaFisica = workpaper.company.rfc.trim().length === 13;
  const isResicoPf = isResico && isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isResico;
  const deadline = calculateDia17Deadline(year, period);
  const periodBadge = `P${String(period).padStart(2, '0')}/${year} · Límite SAT: ${deadline.formattedSpanish}`;

  return (
    <div className="space-y-5">
      <SectionCard as="div" bodyClassName="space-y-4">
        <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Calculator className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Papel de Trabajo Fiscal Día 17 — Parámetros de Cálculo ({workpaper.company.regimenFiscal})
                </h2>
                <StatusBadge tone="blue" className="font-mono">
                  {periodBadge}
                </StatusBadge>
                {isReadOnly && (
                  <StatusBadge tone="slate">
                    Solo lectura
                  </StatusBadge>
                )}
                {existingProvisionPoliza && (
                  <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
                    Provisión ISR/IVA (#{existingProvisionPoliza.folio})
                  </StatusBadge>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                {isResicoPf
                  ? 'RESICO Persona Física (Art. 113-E LISR): tributa sobre ingresos brutos cobrados; ajusta saldo a favor de IVA o tipo de cambio DOF'
                  : isResico
                    ? 'RESICO Persona Moral (Flujo de Efectivo): ajusta pérdidas fiscales por amortizar, pagos provisionales anteriores, saldo a favor de IVA o tipo de cambio DOF'
                    : isPfGeneral
                      ? 'Persona Física (Art. 106 LISR — Tarifa Progresiva): ajusta pérdidas fiscales, pagos provisionales anteriores, saldo a favor de IVA o tipo de cambio DOF'
                      : 'Ajusta el Coeficiente de Utilidad (Art. 14 LISR), pérdidas fiscales por amortizar, saldo a favor de IVA o tipo de cambio DOF'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="visually-hidden" role="status" aria-live="polite">
              {copiedSatDyp ? 'Datos estructurados para Declaraciones y Pagos SAT copiados al portapapeles' : ''}
            </span>
            <Button
              variant="secondary"
              disabled={hasUnsavedParams}
              onClick={handleCopySatDyp}
              title={hasUnsavedParams ? unsavedTitle : 'Copiar datos estructurados para llenar el formulario de Declaraciones y Pagos (DyP) en el portal del SAT'}
              leftIcon={copiedSatDyp ? <Check className="w-4 h-4 text-emerald-700" aria-hidden="true" /> : <Copy className="w-4 h-4 text-slate-600" aria-hidden="true" />}
            >
              <span className={copiedSatDyp ? 'text-emerald-700 font-bold' : ''}>
                {copiedSatDyp ? '¡Copiado para DyP!' : 'Copiar para DyP SAT'}
              </span>
            </Button>

            {onOpenDeliverable && (
              <Button
                variant="secondary"
                disabled={hasUnsavedParams}
                title={hasUnsavedParams ? unsavedTitle : 'Abrir Cédula y Firmas Día 17 para impresión PDF'}
                onClick={() => onOpenDeliverable('DIA17')}
                leftIcon={<FileText className="w-4 h-4 text-blue-700" aria-hidden="true" />}
                className="border-blue-300 text-blue-900"
              >
                Cédula y Firmas Día 17 (PDF)
              </Button>
            )}

            {!isReadOnly && (
              <Button
                variant="primary"
                disabled={genTaxProvisionMutation.isPending || isWriteLocked || hasUnsavedParams || Boolean(existingProvisionPoliza)}
                aria-busy={genTaxProvisionMutation.isPending}
                title={existingProvisionPoliza ? `Ya existe la póliza de provisión #${existingProvisionPoliza.folio} en este periodo` : isWriteLocked ? lockTitle : hasUnsavedParams ? unsavedTitle : 'Contabilizar provisión mensual de ISR e IVA'}
                onClick={() => {
                  if (genTaxProvisionMutation.isPending || isWriteLocked || hasUnsavedParams || Boolean(existingProvisionPoliza)) return;
                  setConfirmProvision(true);
                }}
                className="max-w-full min-w-0"
                leftIcon={genTaxProvisionMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <FileCheck2 className="w-4 h-4" aria-hidden="true" />}
              >
                {genTaxProvisionMutation.isPending ? 'Contabilizando Provisión...' : existingProvisionPoliza ? `Provisión del Mes ya Generada (#${existingProvisionPoliza.folio})` : 'Generar Póliza de Provisión ISR + IVA'}
              </Button>
            )}
          </div>
        </div>

        {!isReadOnly && confirmProvision && (
          <InlineConfirm
            tone="warning"
            ariaLabel="Confirmar póliza de provisión ISR e IVA"
            busy={genTaxProvisionMutation.isPending}
            confirmLabel={genTaxProvisionMutation.isPending ? 'Contabilizando...' : 'Confirmar Póliza'}
            cancelLabel="Cancelar"
            className="w-full justify-between"
            message={
              <span className="font-mono text-[11px]">
                {unpostedPaidCfdisCount > 0 && (
                  <strong className="block font-sans text-amber-950 mb-0.5">
                    Advertencia: hay {unpostedPaidCfdisCount} CFDI(s) pagado(s) sin póliza contable; los saldos en Balanza (118/208/113) podrían diferir de la Cédula Día 17.
                  </strong>
                )}
                {existingProvisionPoliza
                  ? `Ya existe póliza #${existingProvisionPoliza.folio}. ¿Generar nueva? `
                  : ''}
                Debe: Provisión ISR ({formatCurrency(roundArt20Cff(workpaper.isrProvisional.isrNetoAPagar))}) + IVA ({formatCurrency(roundArt20Cff(workpaper.ivaDefinitivo.ivaNetoAPagar))}) · Haber: Impuestos por Pagar 213-01 ({formatCurrency(roundArt20Cff(cap.isrProvisionalAPagar) + roundArt20Cff(cap.ivaDefinitivoAPagar))})
              </span>
            }
            onCancel={() => setConfirmProvision(false)}
            onConfirm={() => {
              if (genTaxProvisionMutation.isPending || isWriteLocked || hasUnsavedParams || !provisionLock.tryAcquire()) return;
              genTaxProvisionMutation.mutate(undefined, {
                onSuccess: () => setConfirmProvision(false)
              });
            }}
          />
        )}
        <PapelDia17ParamsForm
          isResico={isResico} isResicoPf={isResicoPf} isPfGeneral={isPfGeneral}
          isWriteLocked={isWriteLocked} lockTitle={lockTitle} draftParams={draftParams}
          updateDraftField={updateDraftField} normalizeDraftField={normalizeDraftField}
          hasUnsavedParams={hasUnsavedParams} coefError={coefError} tcUsdError={tcUsdError}
          hasValidationError={hasValidationError} isSaving={saveTaxParamsMutation.isPending}
          onSave={() => {
            if (saveTaxParamsMutation.isPending || isWriteLocked || hasValidationError || !saveLock.tryAcquire()) return;
            saveTaxParamsMutation.mutate();
          }}
          onReset={resetTaxParams} lossSync={lossSync} onSyncLosses={applySuggestedLosses}
        />

        {hasUnsavedParams && (
          <AlertBanner tone="warning">
            Tienes parámetros modificados sin aplicar. Haz clic en <strong>Recalcular</strong> para actualizar el ISR, IVA y valuación cambiaria.
          </AlertBanner>
        )}
      </SectionCard>

      {unpostedPaidCfdisCount > 0 && (
        <AlertBanner tone="warning" title={`CFDIs pagados sin póliza contable en el periodo (${unpostedPaidCfdisCount})`}>
          Hay {unpostedPaidCfdisCount} comprobante(s) pagado(s) del periodo sin póliza vinculada; contabilízalos para alinear Balanza, DIOT y Cédula Día 17.
        </AlertBanner>
      )}

      <PapelDia17SummaryBar
        cap={cap} saldoFavorIvaRemanente={workpaper.ivaDefinitivo.saldoFavorIvaRemanente}
        year={year} period={period} retencionesDesglose={workpaper.retencionesDesglose}
      />

      <PapelDia17DypDrawer
        workpaper={workpaper} year={year} period={period}
        hasUnsavedParams={hasUnsavedParams} onCopyFullGuide={handleCopySatDyp} copiedFullGuide={copiedSatDyp}
      />

      <ResicoCashBasisBanner workpaper={workpaper} />

      {(() => {
        const wpWarnings = workpaper as typeof workpaper & {
          efos69bWarnings?: Array<{ uuid: string; rfc: string; severity: string; fecha: string; total: number; message: string }>;
          resicoPmCapWarning?: string;
        };
        return (
          <>
            {wpWarnings.efos69bWarnings && wpWarnings.efos69bWarnings.length > 0 && (
              <AlertBanner
                tone="warning"
                title={`Alerta EFOS 69-B CFF (${wpWarnings.efos69bWarnings.length} comprobante(s) — Respaldo de Materialidad Art. 69-B CFF)`}
              >
                <p className="text-xs mb-1">
                  Los comprobantes de proveedores en listado EFOS (Presunto o Definitivo) requieren seguimiento de materialidad o desvirtuación ante el SAT (Art. 69-B CFF).
                </p>
                <ul className="list-disc pl-4 text-[11px] space-y-0.5">
                  {(showAllEfos ? wpWarnings.efos69bWarnings : wpWarnings.efos69bWarnings.slice(0, 5)).map((w) => (
                    <li key={w.uuid}>
                      <StatusBadge tone={w.severity === 'PRESUNTO' ? 'amber' : 'red'} shape="tag" className="mr-1.5">
                        {w.severity === 'PRESUNTO' ? 'PRESUNTO' : 'DEFINITIVO'}
                      </StatusBadge>
                      <strong className="font-mono">{w.rfc}</strong> · {w.fecha} · <span className="font-mono tabular-nums">{formatCurrency(w.total)}</span> · {w.message}
                    </li>
                  ))}
                </ul>
                {wpWarnings.efos69bWarnings.length > 5 && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setShowAllEfos((p) => !p)} className="mt-1 px-1.5 py-0.5 text-[11px] font-semibold text-amber-950 hover:bg-amber-100">
                    {showAllEfos ? 'Mostrar solo 5 avisos' : `Ver todos los avisos (${wpWarnings.efos69bWarnings.length})`}
                  </Button>
                )}
              </AlertBanner>
            )}
            {wpWarnings.resicoPmCapWarning && (
              <AlertBanner tone="warning" title="Tope de Inversión RESICO PM (Art. 209 LISR)">
                <span className="text-xs">{wpWarnings.resicoPmCapWarning}</span>
              </AlertBanner>
            )}
          </>
        );
      })()}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        <PapelDia17IsrCard workpaper={workpaper} period={period} />
        <PapelDia17IvaCard workpaper={workpaper} />
        <PapelDia17UsdCard
          workpaper={workpaper}
          isPeriodLocked={isWriteLocked}
          isReadOnlyClient={isReadOnly}
          lockTitle={lockTitle}
          hasUnsavedParams={hasUnsavedParams}
          existingExchangePoliza={existingExchangePoliza}
          genExchangePolizaMutation={genExchangePolizaMutation}
        />
      </div>
    </div>
  );
}
