export { type AdminSatRequestSummary, type AdminFielExpirySummary, type AdminSatHealthResponse } from './admin-sat.types';
export { type PlatformAlertSeverity, type PlatformAlertCategory, type PlatformAlertStatus, type AdminPlatformAlert } from './admin-alerts.types';

export interface AdminPlatformMetrics {
  totalUsers: number;
  newUsers7d: number;
  newUsers30d: number;
  totalCompanies: number;
  activeCompaniesCount: number;
  companiesWithFielCount: number;
  totalPolizas: number;
  totalCfdis: number;
  satErrors7d: number;
  supabaseConnected: boolean;
  googleAdsActive: boolean;
  satSoapOnline: boolean;
  lastSyncIso: string;
}

export type PlatformRole = 'SUPERADMIN' | 'SUPPORT_READONLY' | 'BILLING_OPS' | 'NONE';

export type WorkspacePlanTier = 'FREE' | 'PRO' | 'DESPACHO' | 'ENTERPRISE';

export interface AdminUserSummary {
  id: string;
  email: string;
  fullName: string;
  workspaceId?: string;
  workspaceName?: string;
  provider: 'google' | 'email';
  acquisitionSource?: 'google_ads' | 'utm' | 'organic_or_direct';
  gclid?: string;
  utmCampaign?: string;
  utmTerm?: string;
  whatsappPhone?: string | null;
  whatsappHelpRequested?: boolean;
  whatsappOptInSatAlerts?: boolean;
  whatsappCapturedAt?: string | null;
  onboardingFollowupSentAt?: string | null;
  isSuperAdmin: boolean;
  platformRole?: PlatformRole;
  createdAt: string;
  lastSignInAt?: string;
  companiesCount: number;
  status: 'ACTIVO' | 'SUSPENDIDO';
}

export interface AdminCompanySummary {
  id: string;
  name: string;
  rfc: string;
  regimenFiscal: string;
  codigoPostal: string;
  currentYear: number;
  currentPeriod: number;
  userId?: string;
  userWorkspaceId?: string | null;
  userEmail?: string;
  userFullName?: string;
  userProvider?: 'google' | 'email';
  userIsSuperAdmin?: boolean;
  ownerType?: 'user' | 'superadmin' | 'demo';
  createdAt: string;
  polizasCount?: number;
  cfdisCount?: number;
  hasFiel?: boolean;
  fielValidTo?: string | null;
  lastActivityAt?: string | null;
}

export interface AdminBroadcastMessage {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'success';
  active: boolean;
  startsAt?: string | null;
  expiresAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCompanyDetail {
  company: AdminCompanySummary;
  accountsCount: number;
  polizasCount: number;
  cfdisCount: number;
  bankLinesCount: number;
  hasFiel: boolean;
  fielValidTo: string | null;
  fielNumeroSerie: string | null;
  isCurrentPeriodLocked: boolean;
  lastPolizaAt: string | null;
  lastCfdiDate: string | null;
}

export interface AdminAuditLogEntry {
  id: string;
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminUserStatusPayload {
  status: 'ACTIVO' | 'SUSPENDIDO';
  reason?: string;
}

export interface WorkspaceQuota {
  workspaceId: string;
  userId?: string | null;
  planTier: WorkspacePlanTier;
  maxCompanies: number;
  maxCfdisPerMonth: number;
  maxStorageMb: number;
  notes?: string | null;
  updatedAt: string;
  updatedBy?: string | null;
}

export interface WorkspaceQuotaPayload {
  userId?: string | null;
  planTier: WorkspacePlanTier;
  maxCompanies: number;
  maxCfdisPerMonth: number;
  maxStorageMb: number;
  notes?: string | null;
}

export interface AdminPaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminCompaniesPageQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  ownerType?: 'ALL' | 'user' | 'superadmin' | 'demo';
  fielFilter?: 'ALL' | 'WITH_FIEL' | 'WITHOUT_FIEL';
  sortBy?: 'createdAt' | 'polizasCount' | 'cfdisCount';
  sortDir?: 'asc' | 'desc';
}

export interface AdminUsersPageQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: 'ALL' | 'ACTIVO' | 'SUSPENDIDO';
  role?: 'ALL' | PlatformRole;
}

export interface AdminAuditLogsPageQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  action?: string;
  targetType?: string;
}

export interface SupportImpersonationSession {
  companyId: string;
  companyName: string;
  companyRfc: string;
  ownerEmail?: string;
  startedAt: string;
}
