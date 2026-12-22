import { Globe2, Receipt } from 'lucide-react';
import { AlertBanner, Button, ModalShell, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { CfdiSimulatorAmountsSection } from './CfdiSimulatorAmountsSection';
import { CfdiSimulatorHeader } from './CfdiSimulatorHeader';
import type { useComprobanteExtranjero } from './CfdiSimulatorModal';
import { ComprobanteExtranjeroCaptura } from './ComprobanteExtranjeroCaptura';

const DEDUCTIBLE_LABELS: Record<number, string> = {
  100: '100% deducible',
  50: '50% deducible',
  0: 'No deducible (0%)'
};

export function ComprobanteExtranjeroContenido(estado: ReturnType<typeof useComprobanteExtranjero>) {
  const {
    dialogRef, isOpen, isPending, confirmDiscard, setConfirmDiscard, mode, moneda,
    handleMonedaChange, tipoCambio, tipoCambioDisplay, dofRateInfo, applyDofRate,
    subtotalDisplay, ivaDisplay, handleDecimalChange, handleDecimalBlur, deductiblePct,
    setDeductiblePct, fieldErrors, derivedPeriod, isDirty, applyPreset, handleSubmit,
    forceClose, handleRequestClose, isForeign, showDemoPresets, activePeriodLabel,
    effectiveTc, totalOrig, totalMxn
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleRequestClose}
      deferClose={isDirty}
      maxWidth="3xl"
      titleId="modal-sim-cfdi-title"
      icon={isForeign ? <Globe2 className="w-5 h-5" aria-hidden="true" /> : <Receipt className="w-5 h-5" aria-hidden="true" />}
      iconTone={isForeign ? 'blue' : 'amber'}
      title="Registro de Comprobante Extranjero / Gastos Sin CFDI"
      subtitle={
        <span className="inline-flex items-center gap-2 flex-wrap">
          <StatusBadge tone={derivedPeriod.isDifferentFromActive ? 'amber' : 'blue'} shape="tag">
            {derivedPeriod.isDifferentFromActive
              ? `Afectará ${derivedPeriod.label} · activo ${activePeriodLabel}`
              : `Periodo ${derivedPeriod.label}`}
          </StatusBadge>
          <span className="text-slate-600">Sin timbre UUID del SAT · DIOT Tipo 05 / Anexo 24</span>
        </span>
      }
      busy={isPending}
      bodyClassName="space-y-4 scrollable-panel"
      footer={
        <>
          <Button type="button" variant="secondary" size="md" disabled={isPending} onClick={handleRequestClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            form="cfdi-foreign-form"
            variant="primary"
            size="md"
            loading={isPending}
            leftIcon={isForeign ? <Globe2 className="w-4 h-4" aria-hidden="true" /> : <Receipt className="w-4 h-4" aria-hidden="true" />}
          >
            {isPending ? 'Registrando...' : 'Registrar en Bóveda'}
          </Button>
        </>
      }
    >
      {confirmDiscard && (
        <AlertBanner
          tone="warning"
          action={
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setConfirmDiscard(false)}>
                Seguir editando
              </Button>
              <Button type="button" variant="danger" size="sm" onClick={forceClose}>
                Descartar y cerrar
              </Button>
            </div>
          }
        >
          <span className="font-semibold">Tienes datos capturados sin guardar. ¿Deseas descartarlos y cerrar?</span>
        </AlertBanner>
      )}

      {showDemoPresets && <CfdiSimulatorHeader onApplyPreset={applyPreset} />}

      <form id="cfdi-foreign-form" method="post" noValidate onSubmit={handleSubmit} className="space-y-4">
        <ComprobanteExtranjeroCaptura estado={estado} />

        <CfdiSimulatorAmountsSection
          requiresReview={estado.requiresReview}
          mode={mode}
          moneda={moneda}
          onMonedaChange={handleMonedaChange}
          tipoCambio={tipoCambio}
          tipoCambioDisplay={tipoCambioDisplay}
          dofRateInfo={dofRateInfo}
          onApplyDofRate={applyDofRate}
          subtotalDisplay={subtotalDisplay}
          ivaDisplay={ivaDisplay}
          deductiblePct={deductiblePct}
          onDeductiblePctChange={setDeductiblePct}
          onDecimalChange={handleDecimalChange}
          onDecimalBlur={handleDecimalBlur}
          fieldErrors={fieldErrors}
        />

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          <div>
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              {isForeign && moneda !== 'MXN' ? `Importe en ${moneda}` : 'Tratamiento Fiscal'}
            </span>
            <span className="block text-xs font-mono font-semibold text-slate-800 tabular-nums mt-0.5">
              {isForeign && moneda !== 'MXN'
                ? (!Number.isFinite(Number(tipoCambio)) || Number(tipoCambio) <= 0
                    ? 'Tipo de cambio requerido (> 0)'
                    : `${totalOrig.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${moneda} · TC ${effectiveTc.toFixed(4)}`)
                : estado.requiresReview ? 'Pendiente del despacho' : DEDUCTIBLE_LABELS[deductiblePct] ?? `${deductiblePct}% deducible`}
            </span>
          </div>
          <div className="sm:text-right">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              {isForeign && moneda !== 'MXN' ? 'Equivalente MXN' : 'Total MXN'}
            </span>
            <strong className="block text-sm font-mono font-bold text-blue-800 tabular-nums mt-0.5">
              {isForeign && moneda !== 'MXN' && (!Number.isFinite(Number(tipoCambio)) || Number(tipoCambio) <= 0)
                ? formatCurrency(0)
                : formatCurrency(totalMxn)}
            </strong>
          </div>
        </div>
      </form>
    </ModalShell>
  );
}
