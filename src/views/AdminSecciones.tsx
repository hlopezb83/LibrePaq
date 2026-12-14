import { Activity, Building2, ClipboardList, Crown, LayoutDashboard, Megaphone, Plug, RefreshCw, ShieldCheck, Target, Users } from 'lucide-react';
import { AlertBanner, Button, PageHeader, StatusBadge, TabBar, type BadgeTone, type TabBarItem } from '../components/ui';
import type { PlatformRole } from '../shared/admin-types';
import { useSuperAdminManager, type SuperAdminTab } from './admin/useSuperAdminManager';
import { AdminContenido } from './AdminContenido';

function getRoleBadgeMeta(role: PlatformRole): { label: string; tone: BadgeTone } {
  if (role === 'SUPERADMIN') return { label: 'Dueño de Plataforma', tone: 'amber' };
  if (role === 'BILLING_OPS') return { label: 'Operaciones y Cuotas', tone: 'emerald' };
  return { label: 'Soporte Solo Lectura', tone: 'blue' };
}

export function AdminSecciones({m}: {m: ReturnType<typeof useSuperAdminManager>}) {

  const usersCount = m.metrics?.totalUsers ?? m.usersPage?.total ?? 0;
  const companiesCount = m.metrics?.totalCompanies ?? m.companiesPage?.total ?? 0;
  const openAlertsCount = m.openAlertsCount;
  const roleBadge = getRoleBadgeMeta(m.platformRole);

  const adminTabs: Array<TabBarItem<SuperAdminTab>> = [
    { id: 'metrics', label: 'Métricas SaaS', icon: <LayoutDashboard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    { id: 'users', label: 'Usuarios', count: usersCount, icon: <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    { id: 'companies', label: 'Empresas', count: companiesCount, icon: <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    ...(m.canMonitor ? [{
      id: 'integrations' as const, label: 'Integraciones', icon: <Plug className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    }] : []),
    { id: 'ads', label: 'Google Ads', icon: <Target className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    {
      id: 'sat',
      label: 'Salud SAT',
      count: openAlertsCount > 0 ? openAlertsCount : undefined,
      icon: <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    },
    { id: 'broadcast', label: 'Comunicados', icon: <Megaphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    { id: 'audit', label: 'Auditoría', icon: <ClipboardList className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> }
  ];

  const mutatingUserId = m.updateUserStatusMutation.isPending
    ? (m.updateUserStatusMutation.variables?.userId ?? null)
    : m.updateUserRoleMutation.isPending
    ? (m.updateUserRoleMutation.variables?.userId ?? null)
    : null;

  const tabShowsOwnError =
    (m.activeTab === 'metrics' && m.metricsError) ||
    (m.activeTab === 'ads' && m.adsDataError) ||
    (m.activeTab === 'sat' && m.satHealthError) ||
    (m.activeTab === 'audit' && m.auditLogsError);

  return (
    <div className="space-y-4">
      <PageHeader
        icon={
          m.platformRole === 'SUPERADMIN' ? (
            <Crown className="w-5 h-5" aria-hidden="true" />
          ) : (
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          )
        }
        iconTone={m.platformRole === 'SUPERADMIN' ? 'amber' : 'blue'}
        title={
          m.platformRole === 'SUPERADMIN'
            ? 'Panel de SuperAdmin LibrePaq Pro'
            : 'Consola Administrativa LibrePaq Pro'
        }
        titleBadge={
          <StatusBadge
            tone={roleBadge.tone}
            icon={m.platformRole === 'SUPERADMIN' ? <Crown className="w-3 h-3" aria-hidden="true" /> : undefined}
          >
            {roleBadge.label}
          </StatusBadge>
        }
        subtitle={
          <>
            Sesión activa: <span className="font-semibold text-slate-800">{m.user?.email || 'Admin'}</span>
          </>
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={m.isRefreshing}
            loading={m.isRefreshing}
            title={m.isRefreshing ? 'Actualizando datos administrativos...' : 'Actualizar datos de la consola'}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => void m.refetchAll()}
          >
            {m.isRefreshing ? 'Actualizando...' : 'Actualizar'}
          </Button>
        }
        tabs={
          <TabBar
            tabs={adminTabs}
            activeId={m.activeTab}
            onSelect={(id) => m.setActiveTab(id)}
            idPrefix="admin-tab-"
            className="xl:[&_[role=tab]]:grow xl:[&_[role=tab]]:justify-center"
            panelId={`admin-panel-${m.activeTab}`}
            ariaLabel="Secciones de administración de plataforma"
          />
        }
      />

      {m.hasError && !tabShowsOwnError && (
        <AlertBanner
          tone="danger"
          action={
            <Button variant="danger" size="sm" onClick={() => void m.refetchAll()}>
              Reintentar
            </Button>
          }
        >
          Ocurrió un error al consultar algunos datos administrativos. Verifica la conexión e intenta de nuevo.
        </AlertBanner>
      )}

      <AdminContenido m={m} usersCount={usersCount} companiesCount={companiesCount} mutatingUserId={mutatingUserId} />
    </div>
  );
}
