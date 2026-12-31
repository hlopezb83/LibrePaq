import { Check, Copy, Crown, Mail, Megaphone } from 'lucide-react';
import { Button, IconButton, LoadingState, StatusBadge } from '../../components/ui';
import { AdminUserRoleControl, AdminUserStatusControl, filaUsuario } from './AdminUserRowActions';
import { AdminUserWhatsAppAction } from './AdminUserWhatsAppAction';
import { AdminMobileEmptyState } from '../../components/ui/AdminTableEmptyState';
import type { useDirectorioUsuarios } from './SuperAdminUsersTab';
import { formatAdminDate } from './adminFormatters';
import { c35, c98 } from '../../components/ui/cls';

/** Lista compacta en tarjetas para usuarios en pantallas móviles (< md). */
export function AdminUsersMobileList(estado: ReturnType<typeof useDirectorioUsuarios>) {
  const {
    users, isLoading, emptyState, copiedEmail, copyEmail, onViewUserCompanies,
    onToggleUserStatus, onChangeUserRole
  } = estado;
  if (isLoading) {
    return <div className="md:hidden"><LoadingState title="Cargando usuarios..." /></div>;
  }

  if (users.length === 0) {
    return (
      <div className="md:hidden">
        <AdminMobileEmptyState {...emptyState} />
      </div>
    );
  }

  return (
    <ul className="md:hidden space-y-3" aria-label="Lista móvil de usuarios">
      {users.map((u) => {
        const { isMutating, isSuspended, currentRole, workspaceLabel, status, quota } = filaUsuario(u, estado, 'mobile');

        return (
          <li key={u.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 text-xs shadow-2xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-bold text-slate-900 truncate">{u.fullName}</p>
                <div className="text-[11px] text-slate-600 flex items-center gap-1 min-w-0 mt-0.5">
                  <Mail className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{u.email}</span>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    onClick={() => void copyEmail(u.email, u.id)}
                    ariaLabel={`Copiar correo ${u.email}`}
                    icon={copiedEmail === u.id ? <Check className={c98} aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                  />
                </div>
                <AdminUserWhatsAppAction user={u} copiedKey={copiedEmail} onCopyPhone={(phone, id) => void copyEmail(phone, id)} />
              </div>
              {status}
            </div>

            <div className={c35}>
              {currentRole === 'SUPERADMIN' ? (
                <StatusBadge tone="amber" icon={<Crown className="w-3 h-3" aria-hidden="true" />}>SuperAdmin</StatusBadge>
              ) : (
                <StatusBadge tone="blue" shape="tag" className="max-w-full truncate">{workspaceLabel}</StatusBadge>
              )}
              <StatusBadge tone="slate" shape="tag" className="capitalize font-mono">{u.provider}</StatusBadge>
              {!u.isSuperAdmin && u.acquisitionSource === 'google_ads' && (
                <StatusBadge tone="emerald" shape="tag" icon={<Megaphone className="w-3 h-3" aria-hidden="true" />}>Google Ads</StatusBadge>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 border-t border-slate-100 pt-2">
              <span>Registro: {formatAdminDate(u.createdAt)}</span>
              <span>Último: {formatAdminDate(u.lastSignInAt)}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {quota}
              {u.companiesCount > 0 && onViewUserCompanies && (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Ver ${u.companiesCount} empresas de ${u.fullName}`}
                  onClick={() => onViewUserCompanies(u.email.startsWith('UID ') ? u.id : u.email)}
                  className="bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200 font-bold font-mono tabular-nums"
                >
                  {u.companiesCount} empresas →
                </Button>
              )}
              {onChangeUserRole && (
                <AdminUserRoleControl user={u} currentRole={currentRole} isMutating={isMutating} idPrefix="mobile" onChangeUserRole={onChangeUserRole} />
              )}
              {currentRole !== 'SUPERADMIN' && onToggleUserStatus && (
                <AdminUserStatusControl user={u} isSuspended={isSuspended} isMutating={isMutating} onToggleUserStatus={onToggleUserStatus} />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
