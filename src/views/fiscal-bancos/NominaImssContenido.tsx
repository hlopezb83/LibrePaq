import { AlertCircle, Building2, Calculator, CheckCircle2, FileCheck2, RefreshCw, Save } from 'lucide-react';
import { AlertBanner, Button, EmptyState, LoadingState, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { NominaKpiAmarreSection } from './NominaKpiAmarreSection';
import { NominaProvisionPreviewTable } from './NominaProvisionPreviewTable';
import { NominaSuaIsnFormGrid } from './NominaSuaIsnFormGrid';
import type { usePanelNomina } from './NominaImssTab';

export function NominaImssContenido(estado: ReturnType<typeof usePanelNomina>) {
  const {
    activeCompanyId, isLocked, lockReason, effectiveYear, effectivePeriod, loadingCfdis,
    isErrCfdis, refetchCfdis, loadingRep, isErrRep, refetchRep, existingSuaPoliza,
    isrAccountId, extendedAmarre, summary, confirmPoliza, setConfirmPoliza, stateCode,
    handleStateChange, isnRateInput, setIsnRateInput, baseInput, setBaseInput, imssInput,
    setImssInput, rcvInput, setRcvInput, infonavitInput, setInfonavitInput, isDirty,
    isIsnRateValid, saveSettingsMutation, resolvedBase, selectedState, provision,
    provisionError, polizaDate, createPolizaMutation
  } = estado;

  if (isErrCfdis || isErrRep) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-8">
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al cargar datos de Nómina 1.2 y Balanza"
          actions={
            <Button
              variant="primary"
              onClick={() => { void refetchCfdis(); void refetchRep(); }}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Reintentar
            </Button>
          }
        />
      </div>
    );
  }

  if (loadingCfdis || loadingRep) {
    return (
      <LoadingState title="Consolidando CFDIs de Nómina 1.2 (XML real) y balanza de retenciones (216-01-001)..." />
    );
  }

  const periodLabel = `${String(effectivePeriod).padStart(2, '0')}/${effectiveYear}`;
  const polizaButtonTitle = lockReason
    ?? (!provision ? 'Captura al menos un importe patronal o base gravable ISN > $0.00' : 'Registrar póliza de diario en contabilidad');

  return (
    <div className="space-y-5">
      <NominaKpiAmarreSection summary={summary} extendedAmarre={extendedAmarre} periodLabel={periodLabel} isrAccountId={isrAccountId} />

      <SectionCard bodyClassName="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Calculator className="w-5 h-5 text-blue-700 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="nomina-sua-isn-heading" className="text-sm font-bold text-slate-900">Provisión Mensual SUA (IMSS / RCV / INFONAVIT) e ISN Estatal</h2>
                {existingSuaPoliza && (
                  <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
                    Póliza SUA/ISN (#{existingSuaPoliza.folio})
                  </StatusBadge>
                )}
                {isDirty && <StatusBadge tone="amber">Cambios sin guardar</StatusBadge>}
              </div>
              <p className="text-xs text-slate-600">Calcula el Impuesto Sobre Nómina estatal (tasa editable y persistente por periodo) y genera la póliza cuadrada</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              loading={saveSettingsMutation.isPending}
              disabled={isLocked || !isIsnRateValid}
              onClick={() => {
                if (isLocked || !isIsnRateValid || saveSettingsMutation.isPending) return;
                saveSettingsMutation.mutate();
              }}
              title={lockReason ?? (!isIsnRateValid ? 'La tasa ISN debe estar entre 0% y 10%' : 'Guardar estado, tasa ISN y cuotas SUA para este periodo')}
              leftIcon={<Save className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {saveSettingsMutation.isPending ? 'Guardando...' : 'Guardar Parámetros'}
            </Button>
            <Button
              variant="primary"
              loading={createPolizaMutation.isPending}
              disabled={isLocked || !provision || !isIsnRateValid}
              onClick={() => provision && isIsnRateValid && setConfirmPoliza(true)}
              title={polizaButtonTitle}
              className="max-w-full min-w-0"
              leftIcon={<FileCheck2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
            >
              {createPolizaMutation.isPending ? 'Registrando Póliza...' : 'Registrar Póliza de Provisión SUA + ISN'}
            </Button>
          </div>
        </div>

        {confirmPoliza && provision && (
          <div
            role="alertdialog"
            aria-label="Confirmación de póliza SUA e ISN"
            onKeyDown={(e) => { if (e.key === 'Escape') setConfirmPoliza(false); }}
          >
            <AlertBanner
              tone="warning"
              action={
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" autoFocus onClick={() => setConfirmPoliza(false)}>
                    Cancelar
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    loading={createPolizaMutation.isPending}
                    disabled={isLocked}
                    onClick={() => {
                      if (isLocked || createPolizaMutation.isPending) return;
                      createPolizaMutation.mutate({ prov: provision, targetCompanyId: activeCompanyId });
                    }}
                    title={lockReason ?? 'Confirmar y registrar póliza de diario'}
                  >
                    {createPolizaMutation.isPending ? 'Registrando...' : 'Confirmar'}
                  </Button>
                </div>
              }
            >
              {existingSuaPoliza
                ? `Ya existe una póliza SUA/ISN (#${existingSuaPoliza.folio}) en este periodo. ¿Deseas generar otra póliza de DIARIO por `
                : 'Se generará una póliza de DIARIO por '}
              <strong className="font-mono tabular-nums">{formatCurrency(provision.totalProvision)}</strong> con fecha <strong className="font-mono">{formatShortDate(polizaDate)}</strong>.
            </AlertBanner>
          </div>
        )}

        <NominaSuaIsnFormGrid
          isLocked={isLocked}
          lockReason={lockReason}
          stateCode={stateCode}
          selectedStateNotes={selectedState?.notes}
          isnRateInput={isnRateInput}
          baseInput={baseInput}
          totalPercepciones={summary.totalPercepciones}
          resolvedBase={resolvedBase}
          imssInput={imssInput}
          rcvInput={rcvInput}
          infonavitInput={infonavitInput}
          infonavitEstimate={extendedAmarre.infonavitEstimate}
          onStateChange={(code) => { handleStateChange(code); setConfirmPoliza(false); }}
          onIsnRateChange={(val) => { setIsnRateInput(val); setConfirmPoliza(false); }}
          onBaseChange={(val) => { setBaseInput(val); setConfirmPoliza(false); }}
          onImssChange={(val) => { setImssInput(val); setConfirmPoliza(false); }}
          onRcvChange={(val) => { setRcvInput(val); setConfirmPoliza(false); }}
          onInfonavitChange={(val) => { setInfonavitInput(val); setConfirmPoliza(false); }}
        />

        {extendedAmarre.infonavitEstimate.warning && (
          <AlertBanner tone="warning">
            {extendedAmarre.infonavitEstimate.warning}
          </AlertBanner>
        )}

        {provision ? (
          <NominaProvisionPreviewTable provision={provision} />
        ) : provisionError ? (
          <AlertBanner tone="danger">{provisionError}</AlertBanner>
        ) : (
          <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
            <Building2 className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
            <span>Captura importes patronales o nómina gravable para previsualizar la póliza.</span>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
