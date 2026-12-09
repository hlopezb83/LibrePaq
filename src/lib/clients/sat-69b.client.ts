import { dedupe69BRecordsByPrecedence, type Sat69BRecord } from '../sat-69b-storage';
import { apiClient } from '../api-client';
import type { Cloud69BMatch, SatBatchVerifyResultWithErrors } from '../data-client.types';

export { dedupe69BRecordsByPrecedence };
export type { Cloud69BMatch, SatBatchVerifyResultWithErrors };

/** @deprecated Usar `apiClient.checkRfcsAgainstCloud69B` directamente. */
export const checkRfcsAgainstCloud69B = (rfcs: string[], companyId?: string) =>
  apiClient.checkRfcsAgainstCloud69B(rfcs, companyId);

/** @deprecated Usar `apiClient.upsert69BBatchToCloud` directamente. */
export const upsert69BBatchToCloud = (
  records: Sat69BRecord[],
  opts?: { companyId?: string; onProgress?: (done: number, total: number) => void }
) => apiClient.upsert69BBatchToCloud(records, opts);
