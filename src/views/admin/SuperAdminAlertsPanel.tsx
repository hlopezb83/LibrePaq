import { AlertTriangle, Bell, CheckCircle2, Info, RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react';
import { Button, EmptyState, SectionCard, SegmentedControl, StatusBadge, type BadgeTone } from '../../components/ui';
import type {
  AdminPlatformAlert,
  PlatformAlertCategory,
  PlatformAlertSeverity,
  PlatformAlertStatus
} from '../../shared/admin-types';
import { formatAdminDateTime } from './adminFormatters';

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

const FILTER_PILLS: ReadonlyArray<{ id: 'ALL' | PlatformAlertStatus; label: string }> = [
  { id: 'open', label: 'Abiertas' },
  { id: 'acknowledged', label: 'Reconocidas' },
  { id: 'resolved', label: 'Resueltas' },
  { id: 'ALL', label: 'Todas' }
];

const SEVERITY_META: Record<
  PlatformAlertSeverity,
  { label: string; tone: BadgeTone; icon: typeof ShieldAlert }
> = {
  critical: {
    label: 'Crítica',
    tone: 'red',
    icon: ShieldAlert
  },
  warning: {
    label: 'Preventiva',
    tone: 'amber',
    icon: AlertTriangle
  },
  info: {
    label: 'Info',
    tone: 'blue',
    icon: Info
  }
};

const CATEGORY_LABELS: Record<PlatformAlertCategory, string> = {
  fiel_expiry: 'Vigencia e.firma (FIEL)',
  sat_error_spike: 'Errores WebService SAT',
  quota_limit: 'Límite de Cuota',
  system: 'Sistema'
};

function formatDateTimeEsMx(iso?: string | null): string {
  return formatAdminDateTime(iso);
}

export function SuperAdminAlertsPanel({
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

  return (
    <SectionCard as="div" bodyClassName="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-600" aria-hidden="true" />
            Alertas Proactivas de Plataforma
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Detección temprana de certificados e.firma por vencer, picos de rechazo SAT y saturación de cuotas
          </p>
        </div>

        {canManage && (
          <Button
            variant="primary"
            size="sm"
            onClick={onScan}
            disabled={isScanning}
            loading={isScanning}
            title={isScanning ? 'Escaneando salud de plataforma...' : 'Ejecutar escaneo proactivo de alertas SAT y cuotas'}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {isScanning ? 'Escaneando...' : 'Escanear Ahora'}
          </Button>
        )}
      </div>

      <SegmentedControl
        size="sm"
        ariaLabel="Filtrar alertas por estado"
        options={FILTER_PILLS}
        value={statusFilter}
        onChange={onStatusFilterChange}
      />

      {isLoading ? (
        <ul role="status" aria-label="Cargando alertas operativas de la plataforma..." className="space-y-2.5">
          {[0, 1, 2].map((idx) => (
            <li key={idx} aria-hidden="true" className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 flex flex-col md:flex-row md:items-center justify-between gap-3 animate-pulse motion-reduce:animate-none">
              <div className="space-y-2 flex-1">
                <div className="flex items-center gap-2"><div className="h-4 w-16 rounded-full bg-slate-200" /><div className="h-4 w-28 rounded bg-slate-200" /></div>
                <div className="h-3.5 w-2/3 rounded bg-slate-200" />
                <div className="h-3 w-1/2 rounded bg-slate-200" />
              </div>
              <div className="flex items-center gap-1.5"><div className="h-7 w-20 rounded-lg bg-slate-200" /><div className="h-7 w-20 rounded-lg bg-slate-200" /></div>
            </li>
          ))}
        </ul>
      ) : visibleAlerts.length === 0 ? (
        <EmptyState
          variant="dashed"
          tone="slate"
          icon={<Bell className="w-5 h-5" aria-hidden="true" />}
          title="Sin alertas para este filtro"
          description="No hay alertas registradas para el filtro seleccionado."
          actions={
            <>
              {statusFilter !== 'ALL' && (
                <Button variant="secondary" size="sm" onClick={() => onStatusFilterChange('ALL')}>
                  Ver todas las alertas
                </Button>
              )}
              {canManage && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={onScan}
                  disabled={isScanning}
                  loading={isScanning}
                  title={isScanning ? 'Escaneando salud de plataforma...' : 'Ejecutar escaneo proactivo de alertas'}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  {isScanning ? 'Escaneando...' : 'Escanear plataforma'}
                </Button>
              )}
            </>
          }
        />
      ) : (
        <ul className="space-y-2.5">
          {visibleAlerts.map((alert) => {
            const sev = SEVERITY_META[alert.severity];
            const SevIcon = sev.icon;
            const isBusy = isMutatingId === alert.id;
            const companyRfc =
              alert.targetType === 'company' && typeof alert.metadata?.rfc === 'string'
                ? alert.metadata.rfc.trim()
                : '';
            const workspaceId =
              alert.targetType === 'workspace'
                ? alert.targetId?.trim() || (typeof alert.metadata?.workspaceId === 'string' ? alert.metadata.workspaceId.trim() : '')
                : '';

            return (
              <li
                key={alert.id}
                className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={sev.tone} icon={<SevIcon className="w-3 h-3" aria-hidden="true" />}>
                      {sev.label}
                    </StatusBadge>
                    <StatusBadge tone="slate" shape="tag">
                      {CATEGORY_LABELS[alert.category]}
                    </StatusBadge>
                    <span className="font-mono text-[11px] text-slate-600">{alert.code}</span>
                  </div>

                  <p className="text-xs font-bold text-slate-900">{alert.title}</p>
                  <p className="text-xs text-slate-700">{alert.message}</p>
                  <p className="text-[11px] text-slate-600">
                    Detectada: {formatDateTimeEsMx(alert.detectedAt)}
                    {alert.resolvedAt ? ` · Resuelta: ${formatDateTimeEsMx(alert.resolvedAt)}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {onInspectCompanyRfc && companyRfc && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onInspectCompanyRfc(companyRfc)}
                      aria-label={`Ver empresa ${companyRfc} en directorio`}
                      className="bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200"
                    >
                      Ver empresa
                    </Button>
                  )}
                  {onInspectWorkspace && workspaceId && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onInspectWorkspace(workspaceId)}
                      aria-label={`Ver despacho ${workspaceId} en usuarios`}
                      className="bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200"
                    >
                      Ver despacho
                    </Button>
                  )}

                  {canManage && alert.status === 'open' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isBusy}
                      loading={isBusy}
                      title={isBusy ? 'Actualizando alerta...' : 'Marcar alerta como reconocida'}
                      onClick={() => onUpdateStatus(alert.id, 'acknowledged')}
                      className="bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-300"
                    >
                      Reconocer<span className="visually-hidden"> alerta {alert.title}</span>
                    </Button>
                  )}

                  {canManage && alert.status !== 'resolved' && (
                    <Button
                      size="sm"
                      variant="export-outline"
                      disabled={isBusy}
                      loading={isBusy}
                      title={isBusy ? 'Actualizando alerta...' : 'Marcar alerta como resuelta'}
                      onClick={() => onUpdateStatus(alert.id, 'resolved')}
                      leftIcon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      Resolver<span className="visually-hidden"> alerta {alert.title}</span>
                    </Button>
                  )}

                  {canManage && alert.status !== 'open' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isBusy}
                      loading={isBusy}
                      title={isBusy ? 'Actualizando alerta...' : 'Reabrir alerta para seguimiento'}
                      onClick={() => onUpdateStatus(alert.id, 'open')}
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      Reabrir<span className="visually-hidden"> alerta {alert.title}</span>
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
