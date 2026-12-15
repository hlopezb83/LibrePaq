import type {
  FielCredentialStatus,
  SatBatchVerifyResult,
  SatDownloadRequestRecord
} from '../../shared/types';
import type { ExecuteSatSoapDownloadPayload, ExecuteSatSoapDownloadResult } from '../data-client.types';
import { fetchWithTimeout, handleResponse } from './api-helpers';

export const satFielApi = {
  getFielStatus: (companyId: string) =>
    fetchWithTimeout(`/api/sat/fiel?companyId=${encodeURIComponent(companyId)}`).then((r) =>
      handleResponse<FielCredentialStatus>(r)
    ),

  saveFielCredentials: (payload: {
    companyId: string;
    cerBase64?: string;
    keyBase64?: string;
    passphrase: string;
  }) =>
    fetchWithTimeout('/api/sat/fiel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<FielCredentialStatus>(r)),

  updateFielAutoSync: async (payload: {
    companyId: string;
    enabled: boolean;
    frequency: 'WEEKLY' | 'BIWEEKLY' | 'DAILY';
  }): Promise<Partial<FielCredentialStatus>> => ({
    autoSyncEnabled: payload.enabled,
    autoSyncFrequency: payload.frequency
  }),

  generateTestFiel: (companyId: string, passphrase: string) =>
    fetchWithTimeout('/api/sat/fiel/generate-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, passphrase })
    }).then((r) =>
      handleResponse<{
        status: FielCredentialStatus;
        generatedFiles: { cerBase64: string; keyBase64: string; passphrase: string };
      }>(r)
    ),

  getSatDownloadRequests: (companyId: string) =>
    fetchWithTimeout(`/api/sat/requests?companyId=${encodeURIComponent(companyId)}`).then((r) =>
      handleResponse<SatDownloadRequestRecord[]>(r)
    ),

  executeSatSoapDownload: (payload: ExecuteSatSoapDownloadPayload) =>
    fetchWithTimeout('/api/sat/soap-download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<ExecuteSatSoapDownloadResult>(r)),

  verifyPendingSatRequests: (companyId: string) =>
    fetchWithTimeout('/api/sat/verify-pending', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId })
    }).then((r) =>
      handleResponse<{
        ok: boolean;
        updatedCount: number;
        downloadedCount: number;
        rejectedCount?: number;
        partialCount?: number;
        pendingCount?: number;
        message: string;
        details?: string;
      }>(r)
    ),

  verifyCfdisSatBatch: (companyId: string, cfdiIds: string[]) =>
    fetchWithTimeout(
      `/api/companies/${encodeURIComponent(companyId)}/cfdis/verify-sat-batch`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cfdiIds })
      }
    ).then((r) => handleResponse<SatBatchVerifyResult>(r))
};
