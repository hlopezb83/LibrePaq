import type { Sat69BRecord } from '../../shared/sat-69b';
import { dedupe69BRecordsByPrecedence } from '../../shared/sat-69b';
import type { FielCredentialStatus, SatDownloadRequestRecord } from '../../shared/types';
import type { Cloud69BMatch } from '../data-client.types';

function demoAdminUnsupported(op: string): never {
  throw new Error(`DEMO_SANDBOX_UNSUPPORTED: La operación "${op}" requiere una cuenta registrada.`);
}

export const guestDemoAdminStubs = {
  getBroadcastMessage: () => null,
  setBroadcastMessage: () => undefined,
  updateUserProfileWorkspace: async () => undefined,
  getAdminMetrics: async () => demoAdminUnsupported('getAdminMetrics'),
  getAdminCompanies: async () => demoAdminUnsupported('getAdminCompanies'),
  getAdminCompaniesPaginated: async () => demoAdminUnsupported('getAdminCompaniesPaginated'),
  getAdminUsers: async () => demoAdminUnsupported('getAdminUsers'),
  getAdminUsersPaginated: async () => demoAdminUnsupported('getAdminUsersPaginated'),
  publishBroadcast: async () => demoAdminUnsupported('publishBroadcast'),
  clearBroadcast: async () => demoAdminUnsupported('clearBroadcast'),
  getAdminSatHealth: async () => demoAdminUnsupported('getAdminSatHealth'),
  getAdminCompanyDetail: async () => demoAdminUnsupported('getAdminCompanyDetail'),
  setAdminUserStatus: async () => demoAdminUnsupported('setAdminUserStatus'),
  setAdminUserRole: async () => demoAdminUnsupported('setAdminUserRole'),
  deleteAdminCompany: async () => demoAdminUnsupported('deleteAdminCompany'),
  getAdminAuditLogs: async () => demoAdminUnsupported('getAdminAuditLogs'),
  getAdminAuditLogsPaginated: async () => demoAdminUnsupported('getAdminAuditLogsPaginated'),
  recordAdminAuditLog: async () => undefined,
  getWorkspaceQuota: async () => demoAdminUnsupported('getWorkspaceQuota'),
  upsertWorkspaceQuota: async () => demoAdminUnsupported('upsertWorkspaceQuota'),
  getAdminPlatformAlerts: async () => demoAdminUnsupported('getAdminPlatformAlerts'),
  runAdminHealthScan: async () => demoAdminUnsupported('runAdminHealthScan'),
  updateAdminPlatformAlertStatus: async () => demoAdminUnsupported('updateAdminPlatformAlertStatus'),

  async getFielStatus(companyId: string): Promise<FielCredentialStatus> {
    return {
      companyId,
      hasCredentials: false,
      rfcTitular: null,
      nombreTitular: null,
      numeroSerieCertificado: null,
      validFrom: null,
      validTo: null,
      isExpired: false,
      sha1Fingerprint: null,
      certificateBase64: null,
      updatedAt: null
    };
  },

  async getSatDownloadRequests(_companyId: string): Promise<SatDownloadRequestRecord[]> {
    return [];
  },

  async checkRfcsAgainstCloud69B(
    _rfcs: string[],
    _companyId?: string
  ): Promise<{ checkedCount: number; matches: Cloud69BMatch[] }> {
    return { checkedCount: 0, matches: [] };
  },

  async upsert69BBatchToCloud(
    records: Sat69BRecord[],
    opts?: { companyId?: string; onProgress?: (done: number, total: number) => void }
  ): Promise<{ upsertedCount: number }> {
    const uniqueCount = dedupe69BRecordsByPrecedence(records).length;
    opts?.onProgress?.(uniqueCount, uniqueCount);
    return { upsertedCount: uniqueCount };
  }
};
