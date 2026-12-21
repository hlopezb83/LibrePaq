import type { QueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';

// Solo el papel usado para este tablero puede abastecer la consulta fiscal.
// Una invalidación o una respuesta fiscal más reciente conserva la prioridad.
export async function loadDashboardSummary(client: QueryClient, signal: AbortSignal,
  company: string, year?: number, period?: number, load = apiClient.getDashboard.bind(apiClient)) {
  const key = ['fiscal-workpaper', company, year, period];
  const before = client.getQueryState(key);
  const { fiscalWorkpaper: paper, ...summary } = await load(company, year, period);
  const current = client.getQueryState(key);
  if (!signal.aborted && paper && summary.company.id === company && paper.company.id === company &&
      paper.ejercicio === year && paper.periodo === period && current === before &&
      !current?.isInvalidated && current?.fetchStatus !== 'fetching') {
    client.setQueryData(key, paper);
  }
  return summary;
}
