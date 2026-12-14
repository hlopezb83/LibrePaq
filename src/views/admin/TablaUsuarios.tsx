import { Ban, Check, CheckCircle, Copy, Crown, Gauge, Mail, Megaphone } from 'lucide-react';
import { AdminTableEmptyState, Button, IconButton, StatusBadge, TableShell } from '../../components/ui';
import type { PlatformRole } from '../../shared/admin-types';
import { AdminUserRoleControl, AdminUserStatusControl } from './AdminUserRowActions';
import { AdminUserWhatsAppAction } from './AdminUserWhatsAppAction';
import { formatAdminDate } from './adminFormatters';
import type { useDirectorioUsuarios } from './SuperAdminUsersTab';

export function TablaUsuarios(estado: ReturnType<typeof useDirectorioUsuarios>) {
  const {
    users, query, onQueryChange, isLoading, onViewUserCompanies, onToggleUserStatus,
    onChangeUserRole, mutatingUserId, canManageQuotas, copiedEmail, copyEmail,
    hasActiveFilters, openQuotaModal
  } = estado;
  return (
    <>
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
    </>
  );
}
