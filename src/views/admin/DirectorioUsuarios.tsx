import { Download, UserCheck, X } from 'lucide-react';
import { AdminPaginationBar, AdminSearchInput, Button, ClearFiltersButton, SectionCard, Select } from '../../components/ui';
import type { AdminUsersPageQuery } from '../../shared/admin-types';
import { AdminUserQuotaModal } from './AdminUserQuotaModal';
import { AdminUsersMobileList } from './AdminUsersMobileList';
import { ADMIN_ROLE_OPTIONS } from './adminFormatters';
import { exportUsersCsv } from './adminCsvExport';
import type { useDirectorioUsuarios } from './SuperAdminUsersTab';
import { TablaUsuarios } from './TablaUsuarios';

export function DirectorioUsuarios(estado: ReturnType<typeof useDirectorioUsuarios>) {
  const {
    users, total, page, pageSize, totalPages, query, onQueryChange, isLoading, isFetching,
    onViewUserCompanies, onToggleUserStatus, onChangeUserRole, mutatingUserId,
    canManageQuotas, toast, copiedEmail, copyEmail, quotaTarget, statusFilter, roleFilter,
    hasActiveFilters, roleLabel, openQuotaModal, closeQuotaModal
  } = estado;

  return (
    <SectionCard as="div" bodyClassName="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-blue-600" aria-hidden="true" />
            Directorio de Usuarios y Roles de Plataforma
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Consulta en tiempo real, niveles de acceso a consola y control de cuentas
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <span role="status" aria-live="polite" className="text-[11px] font-mono tabular-nums text-slate-600">
            {total.toLocaleString('es-MX')} usuarios
          </span>

          <label htmlFor="admin-users-status-filter" className="visually-hidden">Filtrar por estatus</label>
          <Select
            size="sm"
            id="admin-users-status-filter"
            value={query.status || 'ALL'}
            onChange={(e) => onQueryChange({ ...query, page: 1, status: e.target.value as AdminUsersPageQuery['status'] })}
            className="font-semibold text-slate-700"
          >
            <option value="ALL">Todos los estatus</option>
            <option value="ACTIVO">Activos</option>
            <option value="SUSPENDIDO">Suspendidos</option>
          </Select>

          <label htmlFor="admin-users-role-filter" className="visually-hidden">Filtrar por rol</label>
          <Select
            size="sm"
            id="admin-users-role-filter"
            value={query.role || 'ALL'}
            onChange={(e) => onQueryChange({ ...query, page: 1, role: e.target.value as AdminUsersPageQuery['role'] })}
            className="font-semibold text-slate-700"
          >
            <option value="ALL">Todos los roles</option>
            {ADMIN_ROLE_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>

          <Button
            variant="secondary"
            size="sm"
            disabled={users.length === 0}
            title={users.length === 0 ? 'No hay usuarios en la página actual para exportar' : `Exportar ${users.length} usuarios de la página actual en CSV`}
            leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => {
              exportUsersCsv(users);
              toast.success('CSV exportado', `Se exportaron ${users.length} usuarios de la página actual.`);
            }}
          >
            Exportar CSV
          </Button>

          <AdminSearchInput id="admin-users-search" label="Buscar usuario por correo, nombre o campaña" value={query.search || ''} onDebouncedChange={(search) => onQueryChange({ ...query, page: 1, search })} placeholder="Buscar correo o nombre... (/)" clearAriaLabel="Limpiar búsqueda de usuarios" isFetching={isFetching} className="w-full sm:w-56" />
        </div>
      </div>

      {hasActiveFilters && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]" role="region" aria-label="Filtros activos">
          <span className="text-slate-600 font-semibold">Filtros:</span>
          {query.search && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onQueryChange({ ...query, page: 1, search: '' })}
              aria-label={`Quitar filtro de búsqueda ${query.search}`}
              rightIcon={<X className="w-3 h-3" aria-hidden="true" />}
              className="rounded-full py-0.5 text-[11px] bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100"
            >
              <span>Búsqueda: &ldquo;{query.search}&rdquo;</span>
            </Button>
          )}
          {statusFilter !== 'ALL' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onQueryChange({ ...query, page: 1, status: 'ALL' })}
              aria-label={`Quitar filtro de estatus ${statusFilter}`}
              rightIcon={<X className="w-3 h-3" aria-hidden="true" />}
              className="rounded-full py-0.5 text-[11px] bg-slate-100 text-slate-800 border-slate-200 hover:bg-slate-200"
            >
              <span>Estatus: {statusFilter === 'ACTIVO' ? 'Activos' : 'Suspendidos'}</span>
            </Button>
          )}
          {roleFilter !== 'ALL' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onQueryChange({ ...query, page: 1, role: 'ALL' })}
              aria-label={`Quitar filtro de rol ${roleLabel}`}
              rightIcon={<X className="w-3 h-3" aria-hidden="true" />}
              className="rounded-full py-0.5 text-[11px] bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100"
            >
              <span>Rol: {roleLabel}</span>
            </Button>
          )}
          <ClearFiltersButton
            label="Limpiar todo"
            onClick={() => onQueryChange({ ...query, page: 1, search: '', status: 'ALL', role: 'ALL' })}
          />
        </div>
      )}

      <AdminUsersMobileList
        users={users}
        isLoading={isLoading}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={() => onQueryChange({ ...query, page: 1, search: '', status: 'ALL', role: 'ALL' })}
        mutatingUserId={mutatingUserId}
        copiedEmail={copiedEmail}
        onCopyEmail={(email, userId) => void copyEmail(email, userId)}
        onOpenQuotaModal={openQuotaModal}
        canManageQuotas={canManageQuotas}
        onViewUserCompanies={onViewUserCompanies}
        onToggleUserStatus={onToggleUserStatus}
        onChangeUserRole={onChangeUserRole}
      />

      <TablaUsuarios {...estado} />

      <AdminPaginationBar page={page} totalPages={totalPages} total={total} pageSize={pageSize} itemLabel="usuarios" isFetching={isFetching} onPageChange={(nextPage) => onQueryChange({ ...query, page: nextPage })} />
      <span className="visually-hidden" aria-live="polite">
        {copiedEmail ? 'Correo electrónico copiado al portapapeles' : ''}
      </span>
      <AdminUserQuotaModal target={quotaTarget} canEdit={canManageQuotas} onClose={closeQuotaModal} />
    </SectionCard>
  );
}
