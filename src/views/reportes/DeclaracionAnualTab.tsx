import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Building2, FileSpreadsheet, Loader2, RefreshCw, Scale } from 'lucide-react';
import { Button, EmptyState, SectionCard, StatusBadge } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { computeAnnualProvisionalPaymentsSync } from '../../shared/engine/dia17-annual-sync';
import type { AnnualTaxRegimeType, AnnualTaxSummaryResponse, SaveAnnualTaxInputsPayload } from '../../shared/types/annual-tax.types';
import type { FiscalLossCarryforward } from '../../shared/types/ronda11.types';
import { DeclaracionAnualDypCard } from './DeclaracionAnualDypCard';
import { DeclaracionAnualInputsCard } from './DeclaracionAnualInputsCard';
import { DeclaracionAnualIsrCard, DeclaracionAnualKpiGrid } from './DeclaracionAnualIsrCard';
import { DeclaracionAnualLossesCard, exportDeclaracionAnualXlsx } from './DeclaracionAnualLossesCard';
import {
  DeclaracionAnualConciliationCards,
  DeclaracionAnualPfBaseCard
} from './DeclaracionAnualWorkpapers';

interface DeclaracionAnualTabProps {
  companyId?: string;
  ejercicio?: number;
  onDirtyChange?: (dirty: boolean) => void;
}

const REGIME_LABELS: Record<AnnualTaxRegimeType, string> = {
  PM_GENERAL: 'Persona Moral Régimen General (30%)',
  PM_RESICO: 'Persona Moral RESICO Flujo (30%)',
  PF_ART152: 'Persona Física Tarifa Anual Art. 152',
  PF_RESICO: 'Persona Física RESICO Anual (1%–2.5%)'
};

export function DeclaracionAnualTab({ companyId, ejercicio, onDirtyChange }: DeclaracionAnualTabProps) {
  const { activeCompanyId, activeCompany, isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole } = useCompany();
  const isReadOnly = isReadOnlySupportMode || isReadOnlyClient || effectiveCompanyRole === 'AUXILIAR';
  const toast = useToast();
  const queryClient = useQueryClient();
  const [isExporting, setIsExporting] = useState(false);

  const targetCompanyId = companyId ?? activeCompanyId;
  const targetYear = ejercicio ?? activeCompany?.currentYear ?? 2026;

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['annual-tax', targetCompanyId, targetYear],
    queryFn: () => annualTaxClient.getAnnualTaxSummary(targetCompanyId, targetYear),
    enabled: Boolean(targetCompanyId)
  });

  const dia17Period = 12;
  const { data: dia17Workpaper } = useQuery({
    queryKey: ['fiscal-workpaper', targetCompanyId, targetYear, dia17Period],
    queryFn: () => apiClient.getFiscalWorkpaper(targetCompanyId, targetYear, dia17Period),
    enabled: Boolean(targetCompanyId)
  });

  const { data: yearEndAccounts = [] } = useQuery({
    queryKey: ['accounts', targetCompanyId, targetYear, dia17Period],
    queryFn: () => apiClient.getAccounts(targetCompanyId, targetYear, dia17Period),
    enabled: Boolean(targetCompanyId)
  });

  const saveMutation = useMutation({
    mutationFn: ({ companyId: cid, payload }: { companyId: string; year: number; payload: SaveAnnualTaxInputsPayload }) => {
      if (isReadOnly) throw new Error('Modo solo lectura: no es posible modificar los parámetros anuales.');
      return annualTaxClient.saveAnnualTaxInputs(cid, payload);
    },
    onSuccess: (updated, variables) => {
      queryClient.setQueryData(['annual-tax', variables.companyId, variables.year], updated);
      toast.success('Parámetros anuales guardados y cálculo actualizado');
    },
    onError: (err: unknown) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudieron guardar los parámetros anuales'));
    }
  });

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
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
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
      let losses: FiscalLossCarryforward[] = [];
      try {
        losses = await queryClient.ensureQueryData<FiscalLossCarryforward[]>({
          queryKey: ['annual-tax-losses', targetCompanyId],
          queryFn: () => annualTaxClient.listFiscalLosses(targetCompanyId)
        });
      } catch {
        losses = [];
      }
      await exportDeclaracionAnualXlsx(data, losses);
      toast.success(`Declaración Anual ${data.ejercicio} exportada a Excel (.XLSX)`);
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
              <StatusBadge tone="slate" className="font-mono tabular-nums">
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
          const syncedVal = fromCents(provisionalSync.suggestedCents);
          queryClient.setQueryData<AnnualTaxSummaryResponse>(
            ['annual-tax', targetCompanyId, targetYear],
            (prev) => {
              if (!prev) return prev;
              const netCents =
                toCents(prev.determination.isrAnualCausado) -
                provisionalSync.suggestedCents -
                toCents(prev.determination.isrRetenidoAcreditable);
              return {
                ...prev,
                determination: {
                  ...prev.determination,
                  pagosProvisionalesEfectuados: syncedVal,
                  isrAnualCargoFavor: fromCents(netCents),
                  isrACargo: netCents > 0 ? fromCents(netCents) : 0,
                  isrAFavor: netCents < 0 ? fromCents(Math.abs(netCents)) : 0
                }
              };
            }
          );
          toast.success('Pagos provisionales sincronizados desde Día 17');
        }}
      />
    </div>
  );
}
