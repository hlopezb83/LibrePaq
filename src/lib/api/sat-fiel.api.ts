import type { VerifyPendingSatResult } from '../../shared/types/sat-fiel.types';
import type {
  FielCredentialStatus,
  SatBatchVerifyResult,
  SatDownloadRequestRecord
} from '../../shared/types';
import type { ExecuteSatSoapDownloadPayload, ExecuteSatSoapDownloadResult } from '../data-client.types';
import { jsonBody, request } from './api-request';

export const satFielApi = {
  getFielStatus: (companyId: string) =>
    request<FielCredentialStatus>(`/api/sat/fiel?companyId=${encodeURIComponent(companyId)}`),

  saveFielCredentials: (payload: {
    companyId: string;
    cerBase64?: string;
    keyBase64?: string;
    passphrase: string;
  }) =>
    request<FielCredentialStatus>('/api/sat/fiel', jsonBody('POST', payload)),

  updateFielAutoSync: async (payload: {
    companyId: string;
    enabled: boolean;
    frequency: 'WEEKLY' | 'BIWEEKLY' | 'DAILY';
  }): Promise<Partial<FielCredentialStatus>> => ({
    autoSyncEnabled: payload.enabled,
    autoSyncFrequency: payload.frequency
  }),

  generateTestFiel: (companyId: string, passphrase: string) =>
    request<{
      status: FielCredentialStatus;
      generatedFiles: { cerBase64: string; keyBase64: string; passphrase: string };
    }>('/api/sat/fiel/generate-test', jsonBody('POST', { companyId, passphrase })),

  getSatDownloadRequests: (companyId: string) =>
    request<SatDownloadRequestRecord[]>(`/api/sat/requests?companyId=${encodeURIComponent(companyId)}`),

  executeSatSoapDownload: (payload: ExecuteSatSoapDownloadPayload) =>
    request<ExecuteSatSoapDownloadResult>('/api/sat/soap-download', jsonBody('POST', payload)),

  verifyPendingSatRequests: (companyId: string) =>
    request<VerifyPendingSatResult>('/api/sat/verify-pending', jsonBody('POST', { companyId })),

  verifyCfdisSatBatch: (companyId: string, cfdiIds: string[]) =>
    request<SatBatchVerifyResult>(
      `/api/companies/${encodeURIComponent(companyId)}/cfdis/verify-sat-batch`,
      jsonBody('POST', { cfdiIds })
    )
};
