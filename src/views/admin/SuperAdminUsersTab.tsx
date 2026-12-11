import { useRef, useState } from 'react';
import { Ban, Check, CheckCircle, Copy, Crown, Download, Gauge, Mail, Megaphone, UserCheck, X } from 'lucide-react';
import { AdminPaginationBar, AdminSearchInput, AdminTableEmptyState, Button, ClearFiltersButton, IconButton, SectionCard, Select, StatusBadge, TableShell } from '../../components/ui';
import type { AdminUserSummary, AdminUsersPageQuery, PlatformRole } from '../../shared/admin-types';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { AdminUserRoleControl, AdminUserStatusControl } from './AdminUserRowActions';
import { AdminUserWhatsAppAction } from './AdminUserWhatsAppAction';
import { AdminUserQuotaModal, type AdminUserQuotaTarget } from './AdminUserQuotaModal';
import { AdminUsersMobileList } from './AdminUsersMobileList';
import { ADMIN_ROLE_OPTIONS, formatAdminDate } from './adminFormatters';
import { exportUsersCsv } from './adminCsvExport';

interface SuperAdminUsersTabProps {
  users: AdminUserSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: AdminUsersPageQuery;
  onQueryChange: (next: AdminUsersPageQuery) => void;
  isLoading: boolean;
  isFetching?: boolean;
  onViewUserCompanies?: (query: string) => void;
  onToggleUserStatus?: (userId: string, nextStatus: 'ACTIVO' | 'SUSPENDIDO') => void;
  onChangeUserRole?: (userId: string, nextRole: PlatformRole) => void;
  mutatingUserId?: string | null;
  canManageQuotas?: boolean;
}

export function SuperAdminUsersTab({
  users,
  total,
  page,
  pageSize,
  totalPages,
  query,
  onQueryChange,
  isLoading,
  isFetching = false,
  onViewUserCompanies,
  onToggleUserStatus,
  onChangeUserRole,
  mutatingUserId = null,
  canManageQuotas = false
}: SuperAdminUsersTabProps) {
  const toast = useToast();
  const { copiedKey: copiedEmail, copy: copyEmail } = useCopyToClipboard<string>(1800);
  const [quotaTarget, setQuotaTarget] = useState<AdminUserQuotaTarget | null>(null);
  const lastQuotaTriggerRef = useRef<HTMLButtonElement | null>(null);
  const statusFilter = query.status || 'ALL';
  const roleFilter = query.role || 'ALL';
  const hasActiveFilters = Boolean(query.search || statusFilter !== 'ALL' || roleFilter !== 'ALL');
  const roleLabel = ADMIN_ROLE_OPTIONS.find((r) => r.value === roleFilter)?.label ?? roleFilter;

  const openQuotaModal = (target: AdminUserQuotaTarget, trigger: HTMLButtonElement) => {
    lastQuotaTriggerRef.current = trigger;
    setQuotaTarget(target);
  };

  const closeQuotaModal = () => {
    setQuotaTarget(null);
    requestAnimationFrame(() => lastQuotaTriggerRef.current?.focus());
  };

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

      <TableShell
        caption="Directorio paginado de usuarios registrados y niveles de acceso"
        stickyHeader
        tableClassName="border-separate border-spacing-0"
        className="hidden md:block max-h-[68vh]"
      >
          <thead className="sticky top-0 z-20 bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
            <tr>
              <th scope="col" className="lg:sticky lg:left-0 lg:z-30 py-2.5 px-2.5 border-b lg:border-r border-slate-200 bg-slate-50">Usuario / Correo</th>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50">Despacho / Nivel de acceso</th>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50">Canal / Acceso</th>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50 text-right">Empresas</th>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50">Registro</th>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50">Último acceso</th>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50 text-right">Estado / Control</th>
            </tr>
          </thead>
          <tbody className="text-slate-700">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={`skeleton-${idx}`} aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="flex items-center gap-2"><div className="w-8 h-8 rounded-lg bg-slate-200 shrink-0" /><div><div className="h-3.5 w-28 bg-slate-200 rounded mb-1" /><div className="h-3 w-36 bg-slate-100 rounded" /></div></div></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-5 w-32 bg-slate-200 rounded-lg mb-1" /><div className="h-6 w-28 bg-slate-100 rounded-lg" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-4 w-16 bg-slate-200 rounded mb-1" /><div className="h-3 w-24 bg-slate-100 rounded" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200 text-right"><div className="h-5 w-12 bg-slate-200 rounded-lg ml-auto" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-3.5 w-20 bg-slate-200 rounded" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-3.5 w-20 bg-slate-200 rounded" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200 text-right"><div className="h-5 w-16 bg-slate-200 rounded-full ml-auto" /></td>
                </tr>
              ))
            ) : users.length === 0 ? (
              <AdminTableEmptyState colSpan={7} message="No se encontraron usuarios con estos criterios." hasActiveFilters={hasActiveFilters} onResetFilters={() => onQueryChange({ ...query, page: 1, search: '', status: 'ALL', role: 'ALL' })} />
            ) : (
              users.map((u) => {
                const isMutating = mutatingUserId === u.id;
                const isSuspended = u.status === 'SUSPENDIDO';
                const currentRole: PlatformRole = u.platformRole || (u.isSuperAdmin ? 'SUPERADMIN' : 'NONE');
                const workspaceLabel = u.workspaceName || `Despacho — ${u.fullName}`;

                return (
                  <tr key={u.id} aria-label={`${u.fullName} (${u.email})`} className="erp-virtual-row group hover:bg-slate-50/80 transition">
                    <th scope="row" className="lg:sticky lg:left-0 lg:z-10 bg-white group-hover:bg-slate-50 border-b lg:border-r border-slate-200 py-2.5 px-2.5 max-w-[260px] text-left font-normal">
                      <div className="flex items-start gap-2 min-w-0">
                        <div aria-hidden="true" className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 font-bold flex items-center justify-center shrink-0">
                          {u.fullName.slice(0, 2).toUpperCase() || 'CP'}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-900 truncate" title={u.fullName}>{u.fullName}</p>
                          <div className="text-[11px] text-slate-600 flex items-center gap-1 min-w-0">
                            <Mail className="w-3 h-3 text-slate-600 shrink-0" aria-hidden="true" />
                            <span className="truncate" title={u.email}>{u.email}</span>
                            <IconButton
                              size="sm"
                              variant="ghost"
                              onClick={() => void copyEmail(u.email, u.id)}
                              ariaLabel={`Copiar correo ${u.email}`}
                              title={copiedEmail === u.id ? 'Correo copiado' : `Copiar correo ${u.email}`}
                              className="hover:text-blue-700 hover:bg-blue-50 shrink-0"
                              icon={copiedEmail === u.id ? <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                            />
                          </div>
                          <AdminUserWhatsAppAction user={u} copiedKey={copiedEmail} onCopyPhone={(phone, copyId) => void copyEmail(phone, copyId)} />
                        </div>
                      </div>
                    </th>
                    <td className="py-2.5 px-2.5 max-w-[190px] space-y-1.5 border-b border-slate-200">
                      {currentRole === 'SUPERADMIN' ? (
                        <StatusBadge tone="amber" icon={<Crown className="w-3 h-3" aria-hidden="true" />}>
                          SuperAdmin
                        </StatusBadge>
                      ) : (
                        <div className="max-w-full">
                          <span
                            title={workspaceLabel}
                            className="inline-block max-w-full truncate px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 align-bottom"
                          >
                            {workspaceLabel}
                          </span>
                          {u.workspaceId && <p className="text-[11px] font-mono text-slate-600 mt-0.5 truncate" title={u.workspaceId}>{u.workspaceId}</p>}
                        </div>
                      )}
                      {u.workspaceId && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={(e) => openQuotaModal({ userId: u.id, fullName: u.fullName, email: u.email, workspaceId: u.workspaceId!, workspaceName: u.workspaceName }, e.currentTarget)}
                          title={canManageQuotas ? 'Editar plan y cuota del despacho' : 'Consultar plan y cuota del despacho (solo lectura)'}
                          leftIcon={<Gauge className="w-3 h-3" aria-hidden="true" />}
                          className="border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px]"
                        >
                          {canManageQuotas ? 'Plan / Cuota' : 'Ver Cuota'}<span className="visually-hidden"> de {u.fullName}</span>
                        </Button>
                      )}
                      {onChangeUserRole && (
                        <AdminUserRoleControl user={u} currentRole={currentRole} isMutating={isMutating} idPrefix="desktop" onChangeUserRole={onChangeUserRole} />
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 border-b border-slate-200">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge tone="slate" shape="tag" className="capitalize font-mono">
                          {u.provider}
                        </StatusBadge>
                        {!u.isSuperAdmin && (u.acquisitionSource === 'google_ads' ? (
                          <StatusBadge tone="emerald" shape="tag" icon={<Megaphone className="w-3 h-3" aria-hidden="true" />}>
                            Google Ads
                          </StatusBadge>
                        ) : u.acquisitionSource === 'utm' ? (
                          <StatusBadge tone="blue" shape="tag">Campaña UTM</StatusBadge>
                        ) : (
                          <span className="text-[11px] text-slate-600">Orgánico / Directo</span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-bold font-mono tabular-nums text-slate-900 whitespace-nowrap border-b border-slate-200">
                      {u.companiesCount > 0 && onViewUserCompanies ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={`Ver ${u.companiesCount} empresas de ${u.fullName}`}
                          onClick={() => onViewUserCompanies(u.email.startsWith('UID ') ? u.id : u.email)}
                          className="bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200 font-bold font-mono tabular-nums"
                        >
                          {u.companiesCount} ver →
                        </Button>
                      ) : (
                        <span className="text-slate-600 font-medium font-mono tabular-nums">{u.companiesCount}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-slate-600 text-[11px] whitespace-nowrap border-b border-slate-200">{formatAdminDate(u.createdAt)}</td>
                    <td className="py-2.5 px-2.5 text-slate-600 text-[11px] whitespace-nowrap border-b border-slate-200">{formatAdminDate(u.lastSignInAt)}</td>
                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap border-b border-slate-200">
                      <div className="inline-flex flex-col items-end gap-1.5">
                        <StatusBadge
                          tone={isSuspended ? 'red' : 'emerald'}
                          icon={isSuspended ? <Ban className="w-3 h-3" aria-hidden="true" /> : <CheckCircle className="w-3 h-3" aria-hidden="true" />}
                        >
                          {u.status}
                        </StatusBadge>
                        {currentRole !== 'SUPERADMIN' && onToggleUserStatus && (
                          <AdminUserStatusControl user={u} isSuspended={isSuspended} isMutating={isMutating} onToggleUserStatus={onToggleUserStatus} />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
      </TableShell>

      <AdminPaginationBar page={page} totalPages={totalPages} total={total} pageSize={pageSize} itemLabel="usuarios" isFetching={isFetching} onPageChange={(nextPage) => onQueryChange({ ...query, page: nextPage })} />
      <span className="visually-hidden" aria-live="polite">
        {copiedEmail ? 'Correo electrónico copiado al portapapeles' : ''}
      </span>
      <AdminUserQuotaModal target={quotaTarget} canEdit={canManageQuotas} onClose={closeQuotaModal} />
    </SectionCard>
  );
}
