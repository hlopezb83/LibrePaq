import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { canReadExerciseReports } from '../../lib/rebuild-year';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { SaveAnnualTaxInputsPayload } from '../../shared/types/annual-tax.types';
import { ContenidoDeclaracionAnual } from './ContenidoDeclaracionAnual';

interface DeclaracionAnualTabProps {
  companyId?: string;
  ejercicio?: number;
  onDirtyChange?: (dirty: boolean) => void;
}

export function useDeclaracionAnual({ companyId, ejercicio, onDirtyChange }: DeclaracionAnualTabProps) {
  const { activeCompanyId, activeCompany, isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole } = useCompany();
  const isReadOnly = isReadOnlySupportMode || isReadOnlyClient || effectiveCompanyRole === 'AUXILIAR';
  const toast = useToast();
  const queryClient = useQueryClient();
  const [isExporting, setIsExporting] = useState(false);

  const targetCompanyId = companyId ?? activeCompanyId;
  const targetYear = ejercicio ?? activeCompany?.currentYear ?? 2026;

  const pilot = canReadExerciseReports();
  const { data, isLoading: loading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['annual-tax', targetCompanyId, targetYear],
    queryFn: () => annualTaxClient.getAnnualTaxSummary(targetCompanyId, targetYear),
    enabled: Boolean(targetCompanyId),
    ...(pilot ? { gcTime: 0, staleTime: 0, refetchOnWindowFocus: 'always' as const, refetchOnMount: 'always' as const } : {})
  });
  const isLoading = loading || (pilot && isFetching);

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
    mutationFn: ({
      companyId: cid,
      payload
    }: {
      companyId: string;
      year: number;
      payload: SaveAnnualTaxInputsPayload;
      successMessage?: string;
    }) => {
      if (isReadOnly) throw new Error('Modo solo lectura: no es posible modificar los parámetros anuales.');
      return annualTaxClient.saveAnnualTaxInputs(cid, payload);
    },
    onSuccess: (updated, variables) => {
      queryClient.setQueryData(['annual-tax', variables.companyId, variables.year], updated);
      toast.success(variables.successMessage || 'Parámetros anuales guardados y cálculo actualizado');
    },
    onError: (err: unknown) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudieron guardar los parámetros anuales'));
    }
  });

  return {
    onDirtyChange, isReadOnly, toast, queryClient, isExporting, setIsExporting,
    targetCompanyId, targetYear, data, isLoading, isError, error, refetch, dia17Workpaper,
    yearEndAccounts, saveMutation
  };
}

export function DeclaracionAnualTab(props: DeclaracionAnualTabProps) {
  const estado = useDeclaracionAnual(props);
  return <ContenidoDeclaracionAnual {...estado} />;
}
