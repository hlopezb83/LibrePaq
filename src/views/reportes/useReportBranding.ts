import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import type { Company } from '../../shared/types';
import { DEFAULT_DELIVERABLE_CONFIG, type DeliverableBrandingConfig } from '../../lib/deliverable-branding';

export function useReportBranding(
  company: Company, ejercicio: number, effectivePeriod: number, branding?: Partial<DeliverableBrandingConfig> | null
) {
  const { data: loadedBranding } = useQuery({
    queryKey: ['deliverable-branding', company.id, company.organizationId ?? null, ejercicio, effectivePeriod],
    queryFn: () => apiClient.loadDeliverableBranding(company.id, { organizationId: company.organizationId, year: ejercicio, period: effectivePeriod }),
    enabled: Boolean(company.id) && !branding
  });
  return { ...DEFAULT_DELIVERABLE_CONFIG, ...(loadedBranding ?? {}), ...(branding ?? {}) };
}
