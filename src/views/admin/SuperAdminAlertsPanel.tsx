import type { AdminPlatformAlert, PlatformAlertStatus } from '../../shared/admin-types';
import { AlertasPlataforma } from './AlertasPlataforma';

export interface SuperAdminAlertsPanelProps {
  alerts: AdminPlatformAlert[];
  statusFilter: 'ALL' | PlatformAlertStatus;
  onStatusFilterChange: (s: 'ALL' | PlatformAlertStatus) => void;
  isLoading: boolean;
  isScanning: boolean;
  isMutatingId: string | null;
  canManage?: boolean;
  onScan: () => void;
  onUpdateStatus: (alertId: string, status: PlatformAlertStatus) => void;
  onInspectCompanyRfc?: (rfc: string) => void;
  onInspectWorkspace?: (workspaceId: string) => void;
}

export function useAlertasVisibles({
  alerts,
  statusFilter,
  onStatusFilterChange,
  isLoading,
  isScanning,
  isMutatingId,
  canManage = true,
  onScan,
  onUpdateStatus,
  onInspectCompanyRfc,
  onInspectWorkspace
}: SuperAdminAlertsPanelProps) {
  const visibleAlerts = statusFilter === 'ALL' ? alerts : alerts.filter((a) => a.status === statusFilter);

  return {
    statusFilter, onStatusFilterChange, isLoading, isScanning, isMutatingId, canManage,
    onScan, onUpdateStatus, onInspectCompanyRfc, onInspectWorkspace, visibleAlerts
  };
}

export function SuperAdminAlertsPanel(props: SuperAdminAlertsPanelProps) {
  const estado = useAlertasVisibles(props);
  return <AlertasPlataforma {...estado} />;
}
