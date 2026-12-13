import type { QueryClient } from '@tanstack/react-query';
import { invalidateAccountingQueries } from './api-client';

export function invalidateCfdiRelatedQueries(client: QueryClient, companyId: string): void {
  if (!companyId) return;
  invalidateAccountingQueries(client, [
    'cfdis', 'dashboard', 'fiscal-workpaper', 'diot', 'third-parties', 'cxc-cxp'
  ], companyId);
}
