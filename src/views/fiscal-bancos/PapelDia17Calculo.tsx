import { Calculator, Check, CheckCircle2, Copy, FileCheck2, FileText, Loader2 } from 'lucide-react';
import { AlertBanner, Button, InlineConfirm, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { roundArt20Cff } from '../../shared/engine/sat-dyp-formatter';
import { PapelDia17ParamsForm } from './PapelDia17ParamsForm';
import type { usePanelDia17 } from './PapelDia17Tab';

type Estado = ReturnType<typeof usePanelDia17>;

type Props = {
  estado: Estado;
  workpaper: NonNullable<Estado['workpaper']>;
  periodBadge: string;
  isResico: boolean;
  isResicoPf: boolean;
  isPfGeneral: boolean;
  cap: NonNullable<Estado['workpaper']>['resumenLineaCapturaSat'];
};

export function PapelDia17Calculo({
  estado, workpaper, periodBadge, isResico, isResicoPf, isPfGeneral, cap
}: Props) {
  const {
    onOpenDeliverable, isReadOnly, isWriteLocked, lockTitle, unsavedTitle, confirmProvision,
    setConfirmProvision, provisionLock, saveLock, draftParams, updateDraftField,
    normalizeDraftField, hasUnsavedParams, coefError, tcUsdError, hasValidationError,
    existingProvisionPoliza, unpostedPaidCfdisCount, lossSync, applySuggestedLosses,
    resetTaxParams, copiedSatDyp, handleCopySatDyp, saveTaxParamsMutation,
    genTaxProvisionMutation
  } = estado;
  return (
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
  );
}
