import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import type { Company } from '../../shared/types';
import { queryKeys } from '../../lib/query-keys';

export function useReportSegment(company: Company, ejercicio: number, effectivePeriod: number, selectedSegmentId: string) {
  const { data: segments = [] } = useQuery({
    queryKey: queryKeys.businessSegments(company.id),
    queryFn: () => apiClient.listBusinessSegments(company.id),
    enabled: Boolean(company.id)
  });
  const {
    data: segmentReports,
    isLoading: isLoadingSegment,
    isError: isSegmentError,
    error: segmentError
  } = useQuery({
    queryKey: ['reports', company.id, ejercicio, effectivePeriod, selectedSegmentId],
    queryFn: () => apiClient.getSegmentFinancialStatements(company.id, ejercicio, effectivePeriod, selectedSegmentId),
    enabled: Boolean(company.id && selectedSegmentId)
  });
  return { segments, segmentReports, isLoadingSegment, isSegmentError, segmentError };
}
