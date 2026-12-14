import { canDeletePlatformTenants, canManageBillingAndQuotas, canManagePlatformRoles, canPublishPlatformBroadcast } from '../shared/superadmin';
import { SuperAdminMetricsCards } from './admin/SuperAdminMetricsCards';
import { SuperAdminUsersTab } from './admin/SuperAdminUsersTab';
import { AdminIntegrations } from './admin/AdminIntegrations';
import { SuperAdminCompaniesTab } from './admin/SuperAdminCompaniesTab';
import { SuperAdminAdsTab } from './admin/SuperAdminAdsTab';
import { SuperAdminSatHealthTab } from './admin/SuperAdminSatHealthTab';
import { SuperAdminBroadcastTab } from './admin/SuperAdminBroadcastTab';
import { SuperAdminAuditTab } from './admin/SuperAdminAuditTab';
import { useSuperAdminManager } from './admin/useSuperAdminManager';

export function AdminContenido({ m, usersCount, companiesCount, mutatingUserId }: {
  m: ReturnType<typeof useSuperAdminManager>;
  usersCount: number;
  companiesCount: number;
  mutatingUserId: string | null;
}) {
  return (
    <div role="tabpanel" id={`admin-panel-${m.activeTab}`} aria-labelledby={`admin-tab-${m.activeTab}`}>
      {m.activeTab === 'metrics' && (
        <SuperAdminMetricsCards
          metrics={m.metrics}
          usersCount={usersCount}
          companiesCount={companiesCount}
          isLoading={m.loadingMetrics}
          onRefresh={() => void m.refetchAll()}
          isRefreshing={m.isRefreshing}
          isError={m.metricsError}
          onNavigateTab={m.setActiveTab}
          onNavigateFielCompanies={() => {
            m.setCompaniesQuery((prev) => ({ ...prev, page: 1, ownerType: 'ALL', fielFilter: 'WITH_FIEL' }));
            m.setActiveTab('companies');
          }}
        />
      )}

      {m.activeTab === 'users' && (
        <SuperAdminUsersTab
          users={m.usersPage?.items ?? []}
          total={m.usersPage?.total ?? 0}
          page={m.usersPage?.page ?? m.usersQuery.page ?? 1}
          pageSize={m.usersPage?.pageSize ?? m.usersQuery.pageSize ?? 20}
          totalPages={m.usersPage?.totalPages ?? 1}
          query={m.usersQuery}
          onQueryChange={m.setUsersQuery}
          isLoading={m.loadingUsersPage}
          isFetching={m.fetchingUsersPage}
          onViewUserCompanies={(q) => m.setActiveTab('companies', q)}
          onToggleUserStatus={canManageBillingAndQuotas(m.platformRole) ? (userId, status) => m.updateUserStatusMutation.mutate({ userId, status }) : undefined}
          onChangeUserRole={canManagePlatformRoles(m.platformRole) ? (userId, platformRole) => m.updateUserRoleMutation.mutate({ userId, platformRole }) : undefined}
          canManageQuotas={canManageBillingAndQuotas(m.platformRole)}
          mutatingUserId={mutatingUserId}
        />
      )}

      {m.canMonitor && m.activeTab === 'integrations' && m.user && (
        <AdminIntegrations key={m.user.id} actor={m.user.id} initialCompany={m.initialIntegration} />
      )}

      {m.activeTab === 'companies' && (
        <SuperAdminCompaniesTab
          companies={m.companiesPage?.items ?? []}
          total={m.companiesPage?.total ?? 0}
          page={m.companiesPage?.page ?? m.companiesQuery.page ?? 1}
          pageSize={m.companiesPage?.pageSize ?? m.companiesQuery.pageSize ?? 20}
          totalPages={m.companiesPage?.totalPages ?? 1}
          query={m.companiesQuery}
          onQueryChange={m.setCompaniesQuery}
          users={m.users}
          isLoading={m.loadingCompaniesPage}
          isFetching={m.fetchingCompaniesPage}
          platformRole={m.platformRole}
          onDeleteCompany={canDeletePlatformTenants(m.platformRole) ? async (id) => { await m.deleteCompanyMutation.mutateAsync(id); } : undefined}
          isDeletingCompany={m.deleteCompanyMutation.isPending}
        />
      )}

      {m.activeTab === 'ads' && (
        <SuperAdminAdsTab users={m.users} companies={m.companies} isLoading={m.loadingAdsData} isError={m.adsDataError} onRetry={() => void m.refetchAll()} />
      )}

      {m.activeTab === 'sat' && (
        <SuperAdminSatHealthTab
          satHealth={m.satHealth}
          isLoading={m.loadingSatHealth}
          isError={m.satHealthError}
          onRetry={() => void m.refetchSatHealth()}
          alerts={m.alerts}
          alertsStatusFilter={m.alertsStatusFilter}
          onAlertsStatusFilterChange={m.setAlertsStatusFilter}
          loadingAlerts={m.loadingAlerts}
          scanningAlerts={m.scanAlertsMutation.isPending}
          mutatingAlertId={m.updateAlertStatusMutation.isPending ? (m.updateAlertStatusMutation.variables?.alertId ?? null) : null}
          canManageAlerts={canManageBillingAndQuotas(m.platformRole)}
          onScanAlerts={() => m.scanAlertsMutation.mutate()}
          onUpdateAlertStatus={(alertId, status) => m.updateAlertStatusMutation.mutate({ alertId, status })}
          onInspectCompanyRfc={(rfc: string) => m.setActiveTab('companies', rfc)}
          onInspectWorkspace={(q: string) => {
            m.setUsersQuery((prev) => ({ ...prev, page: 1, search: q, status: 'ALL', role: 'ALL' }));
            m.setActiveTab('users');
          }}
        />
      )}

      {m.activeTab === 'broadcast' && <SuperAdminBroadcastTab canManage={canPublishPlatformBroadcast(m.platformRole)} />}

      {m.activeTab === 'audit' && (
        <SuperAdminAuditTab
          logs={m.auditPage?.items ?? []}
          total={m.auditPage?.total ?? 0}
          page={m.auditPage?.page ?? m.auditQuery.page ?? 1}
          pageSize={m.auditPage?.pageSize ?? m.auditQuery.pageSize ?? 25}
          totalPages={m.auditPage?.totalPages ?? 1}
          query={m.auditQuery}
          onQueryChange={m.setAuditQuery}
          isLoading={m.loadingAuditPage}
          isFetching={m.fetchingAuditPage}
          isError={m.auditLogsError}
          onRetry={() => void m.refetchAuditLogs()}
        />
      )}
    </div>
  );
}
