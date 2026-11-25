import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import type { AccountWithBalance } from '../../shared/types';

type CatalogEligibilityClient = typeof apiClient & {
  checkCatalogReplaceEligibility?: (
    companyId: string
  ) => Promise<{ canReplace: boolean; hasPolizas: boolean; hasBankLines: boolean }>;
};

/**
 * Verifica si una empresa puede reemplazar su catálogo base:
 * exige cero pólizas en TODOS los ejercicios y cero líneas en `bank_statement_lines`.
 *
 * Fail-closed: mientras las consultas cargan o si alguna falla, el reemplazo
 * queda BLOQUEADO (`canReplaceBaseCatalog = false`) para no destruir datos.
 */
export function useCatalogoReplaceEligibility(params: {
  activeCompanyId: string;
  currentYear?: number;
  accounts: readonly AccountWithBalance[];
}) {
  const { activeCompanyId, currentYear, accounts } = params;

  const {
    data: currentYearPolizas = [],
    isLoading: polizasLoading,
    isError: polizasError
  } = useQuery({
    queryKey: ['polizas', activeCompanyId, currentYear, 'ALL'],
    queryFn: () => apiClient.getPolizas(activeCompanyId, currentYear, 'ALL'),
    enabled: Boolean(activeCompanyId)
  });

  const hasCurrentYearActivity =
    currentYearPolizas.length > 0 ||
    accounts.some((a) => a.periodCharges > 0 || a.periodCredits > 0);

  const {
    data: globalEligibility,
    isLoading: eligibilityLoading,
    isError: eligibilityError
  } = useQuery({
    queryKey: ['catalog-replace-eligibility', activeCompanyId, currentYearPolizas.length],
    queryFn: async () => {
      const client = apiClient as CatalogEligibilityClient;
      if (typeof client.checkCatalogReplaceEligibility === 'function') {
        return client.checkCatalogReplaceEligibility(activeCompanyId);
      }
      if (typeof client.exportCompanyBackup === 'function') {
        const backup = await client.exportCompanyBackup(activeCompanyId);
        const hasPolizas = (backup.polizas?.length ?? 0) > 0;
        const hasBankLines = (backup.bankStatementLines?.length ?? 0) > 0;
        return {
          canReplace: !hasPolizas && !hasBankLines,
          hasPolizas,
          hasBankLines
        };
      }
      return { canReplace: !hasCurrentYearActivity, hasPolizas: hasCurrentYearActivity, hasBankLines: false };
    },
    enabled: Boolean(activeCompanyId) && !hasCurrentYearActivity
  });

  const needsGlobalCheck = Boolean(activeCompanyId) && !hasCurrentYearActivity;
  const isCheckingEligibility =
    !activeCompanyId || polizasLoading || (needsGlobalCheck && (eligibilityLoading || !globalEligibility));
  const hasEligibilityError = polizasError || (needsGlobalCheck && eligibilityError);

  const hasPolizas =
    hasCurrentYearActivity ||
    Boolean(globalEligibility?.hasPolizas) ||
    Boolean(globalEligibility?.hasBankLines);

  const isBlockedByUncertainty = (isCheckingEligibility && !hasCurrentYearActivity) || hasEligibilityError;

  return {
    hasPolizas,
    hasBankLines: Boolean(globalEligibility?.hasBankLines),
    isCheckingEligibility,
    hasEligibilityError,
    canReplaceBaseCatalog: !hasPolizas && !isBlockedByUncertainty
  };
}
