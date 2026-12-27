import { AlertCircle, Building2, FileSpreadsheet, Loader2, RefreshCw, Scale } from 'lucide-react';
import { Button, EmptyState, SectionCard, StatusBadge } from '../../components/ui';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { computeAnnualProvisionalPaymentsSync } from '../../shared/engine/dia17-annual-sync';
import type { AnnualTaxRegimeType } from '../../shared/types/annual-tax.types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import { DeclaracionAnualDypCard } from './DeclaracionAnualDypCard';
import { DeclaracionAnualInputsCard } from './DeclaracionAnualInputsCard';
import { DeclaracionAnualIsrCard, DeclaracionAnualKpiGrid } from './DeclaracionAnualIsrCard';
import { DeclaracionAnualLossesCard, exportDeclaracionAnualXlsx } from './DeclaracionAnualLossesCard';
import { DeclaracionAnualConciliationCards, DeclaracionAnualPfBaseCard } from './DeclaracionAnualWorkpapers';
import type { useDeclaracionAnual } from './DeclaracionAnualTab';
import { useEntregaOperativa } from '../../hooks/useEntregaOperativa';
import { c0, c143 } from '../../components/ui/cls';

const REGIME_LABELS: Record<AnnualTaxRegimeType, string> = {
  PM_GENERAL: 'Persona Moral Régimen General (30%)',
  PM_RESICO: 'Persona Moral RESICO Flujo (30%)',
  PF_ART152: 'Persona Física Tarifa Anual Art. 152',
  PF_RESICO: 'Persona Física RESICO Anual (1%–2.5%)'
};

export function ContenidoDeclaracionAnual(estado: ReturnType<typeof useDeclaracionAnual>) {
  const {
    onDirtyChange, isReadOnly, toast, queryClient, isExporting, setIsExporting,
    targetCompanyId, targetYear, data, isLoading, isError, error, refetch, dia17Workpaper,
    yearEndAccounts, saveMutation
  } = estado;

  const { deliver } = useEntregaOperativa(targetCompanyId,targetYear,12,data);
  if (!targetCompanyId) {
    return (
      <EmptyState
        variant="card"
        tone="slate"
        icon={<Building2 className="w-6 h-6" aria-hidden="true" />}
        title="Sin empresa seleccionada"
        description="Selecciona o crea una empresa para calcular su Declaración Anual LISR."
      />
    );
  }

  if (isError) {
    return (
      <div role="alert">
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al calcular la Declaración Anual"
          description={toFriendlyErrorMessage(error, 'Error al calcular la Declaración Anual')}
          actions={
            <Button variant="primary" size="sm" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>
              Reintentar
            </Button>
          }
        />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <SectionCard as="div" className="p-8! text-center">
        <div role="status" aria-live="polite" aria-busy="true" className="text-xs text-slate-600 flex items-center justify-center gap-2">
          <Loader2 className={c143} aria-hidden="true" />
          <span>Calculando Declaración Anual, Ajuste por Inflación INPC, CUCA y CUFIN...</span>
        </div>
      </SectionCard>
    );
  }

  const { inflation, reconciliation, determination, inputs } = data;
  const isPersonaFisica =
    determination.tipoRegimenAnual === 'PF_RESICO' || determination.tipoRegimenAnual === 'PF_ART152';
  const dia17PagosPreviosCents = dia17Workpaper
    ? toCents(
        Math.max(0, dia17Workpaper.isrProvisional.pagosProvisionalesPrevios) +
          Math.max(0, dia17Workpaper.isrProvisional.isrNetoAPagar)
      )
    : toCents(determination.pagosProvisionalesEfectuados);
  const provisionalSync = computeAnnualProvisionalPaymentsSync(
    dia17PagosPreviosCents,
    toCents(determination.pagosProvisionalesEfectuados)
  );
  const detectedCapital301Cents = isPersonaFisica
    ? 0
    : yearEndAccounts
        .filter(
          (a) =>
            a.isAffectable &&
            (a.code.startsWith('301') || (a.satGroupCode ?? '').startsWith('301'))
        )
        .reduce(
          (sum, a) => sum + Math.max(0, toCents(a.periodCredits) - toCents(a.periodCharges)),
          0
        );

  const handleExportXlsx = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const losses = await queryClient.ensureQueryData<FiscalLossCarryforward[]>({
        queryKey: ['annual-tax-losses', targetCompanyId],
        queryFn: () => annualTaxClient.listFiscalLosses(targetCompanyId)
      });
      await deliver(async () => {
        await exportDeclaracionAnualXlsx(data, losses);
        toast.success(`Declaración Anual ${data.ejercicio} exportada a Excel (.XLSX)`);
      });
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo exportar la Declaración Anual a Excel.'));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <SectionCard
        as="div"
        icon={<Scale className="w-5 h-5" aria-hidden="true" />}
        iconTone="blue"
        title={`Declaración Anual LISR — Ejercicio ${data.ejercicio}`}
        subtitle={`${data.company.name} (${data.company.rfc}) • ${REGIME_LABELS[determination.tipoRegimenAnual]}`}
        actions={
          <>
            {!isPersonaFisica && (
              <StatusBadge tone="slate" className={c0}>
                Factor Act. INPC: {determination.factorActualizacionInpc.toFixed(4)}
              </StatusBadge>
            )}
            <Button
              variant="export"
              size="sm"
              loading={isExporting}
              className="no-print"
              onClick={() => void handleExportXlsx()}
              leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Exportar Excel (.XLSX)
            </Button>
          </>
        }
        bodyClassName="mt-0!"
      >
        {null}
      </SectionCard>

      <DeclaracionAnualKpiGrid determination={determination} reconciliation={reconciliation} />

      {isPersonaFisica ? (
        <DeclaracionAnualPfBaseCard determination={determination} reconciliation={reconciliation} />
      ) : (
        <DeclaracionAnualConciliationCards
          ejercicio={data.ejercicio}
          determination={determination}
          reconciliation={reconciliation}
          inflation={inflation}
        />
      )}

      <DeclaracionAnualIsrCard ejercicio={data.ejercicio} determination={determination} inputs={inputs} />

      <DeclaracionAnualDypCard summary={data} />

      <DeclaracionAnualLossesCard companyId={targetCompanyId} ejercicio={data.ejercicio} tipoRegimenAnual={determination.tipoRegimenAnual} isReadOnly={isReadOnly} />

      <DeclaracionAnualInputsCard
        inputs={inputs}
        tipoRegimenAnual={determination.tipoRegimenAnual}
        isSaving={saveMutation.isPending}
        isReadOnly={isReadOnly}
        onSave={(payload) => saveMutation.mutate({ companyId: targetCompanyId, year: targetYear, payload })}
        onDirtyChange={onDirtyChange}
        provisionalSync={provisionalSync}
        suggestedCucaAportacionesCents={detectedCapital301Cents}
        onSyncDia17Provisional={() => {
          if (isReadOnly || saveMutation.isPending) return;
          const syncedVal = fromCents(provisionalSync.suggestedCents);
          saveMutation.mutate({
            companyId: targetCompanyId,
            year: targetYear,
            payload: {
              ...inputs,
              pagosProvisionalesEfectuados: syncedVal
            },
            successMessage: 'Pagos provisionales sincronizados desde Día 17 y guardados'
          });
        }}
      />
    </div>
  );
}
