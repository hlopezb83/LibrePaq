import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BankPeriod } from '../../lib/bank-review';
import { apiClient } from '../../lib/api-client';
import { statementLines, type StatementReceipt } from '../../lib/librecarga/estados';
import type { BankReconciliationResponse } from '../../shared/types';
import { possibleEntries, sourcePages, type BankEvidence } from './evidenciaBancaria';

export function useEvidenciaBancaria(data?: BankReconciliationResponse, scope?: BankPeriod, item?: StatementReceipt,
  actor?: string): BankEvidence {
  const company = data?.account.companyId;
  const year = data?.ejercicio;
  const period = data?.periodo;
  const enabled = !!company && !!year && !!period && period <= 12 && data.account.currency === 'MXN' &&
    data.statementLines.some(l => !l.matchedMovementId && l.ejercicio === year && l.periodo === period);
  const settings = { retry: false, gcTime: 0, refetchOnWindowFocus: false };
  const docs = useQuery({
    ...settings, enabled,
    queryKey: ['cfdis', company, 'bank-review', actor, year, period],
    queryFn: () => apiClient.getCfdis(company!, { ejercicio: year, periodo: period, includeXml: false }),
  });
  const books = useQuery({
    ...settings, enabled,
    queryKey: ['polizas', company, 'bank-review', actor, year, period],
    queryFn: () => apiClient.getPolizas(company!, year, period),
  });
  const lines = useQuery({
    ...settings, enabled: !!scope && !!item && item.count > 0,
    queryKey: ['erp27-lines', scope, item?.id, item?.version, item?.support],
    queryFn: ({ signal }) => statementLines(scope!, item!, signal),
  });
  const entries = useMemo(() => enabled && data && books.data && docs.data && !books.isError && !docs.isError
    ? possibleEntries(data, books.data, docs.data) : new Map<string, never[]>(),
    [enabled, data, books.data, docs.data, books.isError, docs.isError]);
  const pages = useMemo(() => data && item && lines.data && !lines.isError
    ? sourcePages(data, lines.data) : new Map<string, number>(), [data, item, lines.data, lines.isError]);
  return { entries, pages, document: item, scope, checking: enabled && (books.fetchStatus !== 'idle' || docs.fetchStatus !== 'idle'),
    failed: enabled && (books.isError || docs.isError) };
}
