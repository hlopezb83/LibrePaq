import { Ban, Check, CheckCircle, Copy, Crown, Gauge, Mail, Megaphone } from 'lucide-react';
import { Button, EmptyState, IconButton, LoadingState, StatusBadge } from '../../components/ui';
import type { AdminUserSummary, PlatformRole } from '../../shared/admin-types';
import { AdminUserRoleControl, AdminUserStatusControl } from './AdminUserRowActions';
import { AdminUserWhatsAppAction } from './AdminUserWhatsAppAction';
import type { AdminUserQuotaTarget } from './AdminUserQuotaModal';
import { formatAdminDate } from './adminFormatters';

interface AdminUsersMobileListProps {
  users: AdminUserSummary[];
  isLoading: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  mutatingUserId: string | null;
  copiedEmail: string | null;
  onCopyEmail: (email: string, userId: string) => void;
  onOpenQuotaModal: (target: AdminUserQuotaTarget, triggerEl: HTMLButtonElement) => void;
  canManageQuotas: boolean;
  onViewUserCompanies?: (query: string) => void;
  onToggleUserStatus?: (userId: string, nextStatus: 'ACTIVO' | 'SUSPENDIDO') => void;
  onChangeUserRole?: (userId: string, nextRole: PlatformRole) => void;
}

/** Lista compacta en tarjetas para usuarios en pantallas móviles (< md). */
export function AdminUsersMobileList({
  users,
  isLoading,
  hasActiveFilters,
  onResetFilters,
  mutatingUserId,
  copiedEmail,
  onCopyEmail,
  onOpenQuotaModal,
  canManageQuotas,
  onViewUserCompanies,
  onToggleUserStatus,
  onChangeUserRole
}: AdminUsersMobileListProps) {
  if (isLoading) {
    return <div className="md:hidden"><LoadingState title="Cargando usuarios..." /></div>;
  }

  if (users.length === 0) {
    return (
      <div className="md:hidden">
        <EmptyState
          variant="dashed"
          tone="slate"
          title="No se encontraron usuarios con estos criterios."
          actions={
            hasActiveFilters ? (
              <Button size="sm" variant="secondary" onClick={onResetFilters}>Limpiar filtros</Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <ul className="md:hidden space-y-3" aria-label="Lista móvil de usuarios">
      {users.map((u) => {
        const isMutating = mutatingUserId === u.id;
        const isSuspended = u.status === 'SUSPENDIDO';
        const currentRole: PlatformRole = u.platformRole || (u.isSuperAdmin ? 'SUPERADMIN' : 'NONE');
        const workspaceLabel = u.workspaceName || `Despacho — ${u.fullName}`;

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
                    onClick={() => onCopyEmail(u.email, u.id)}
                    ariaLabel={`Copiar correo ${u.email}`}
                    icon={copiedEmail === u.id ? <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                  />
                </div>
                <AdminUserWhatsAppAction user={u} copiedKey={copiedEmail} onCopyPhone={onCopyEmail} />
              </div>
              <StatusBadge
                tone={isSuspended ? 'red' : 'emerald'}
                icon={isSuspended ? <Ban className="w-3 h-3" aria-hidden="true" /> : <CheckCircle className="w-3 h-3" aria-hidden="true" />}
              >
                {u.status}
              </StatusBadge>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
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
              {u.workspaceId && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={(e) => onOpenQuotaModal({ userId: u.id, fullName: u.fullName, email: u.email, workspaceId: u.workspaceId!, workspaceName: u.workspaceName }, e.currentTarget)}
                  leftIcon={<Gauge className="w-3 h-3" aria-hidden="true" />}
                  className="border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px]"
                >
                  {canManageQuotas ? 'Plan / Cuota' : 'Ver Cuota'}
                </Button>
              )}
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
