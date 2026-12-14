export type PlatformAlertSeverity = 'info' | 'warning' | 'critical';

export type PlatformAlertCategory = 'fiel_expiry' | 'sat_error_spike' | 'quota_limit' | 'system';

export type PlatformAlertStatus = 'open' | 'acknowledged' | 'resolved';

export interface AdminPlatformAlert {
  id: string;
  code: string;
  severity: PlatformAlertSeverity;
  category: PlatformAlertCategory;
  title: string;
  message: string;
  targetType: string;
  targetId: string | null;
  status: PlatformAlertStatus;
  metadata: Record<string, unknown>;
  detectedAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}
