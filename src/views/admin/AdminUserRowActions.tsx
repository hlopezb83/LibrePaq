import { useEffect, useRef, useState } from 'react';
import { Ban, CheckCircle, Gauge, RotateCcw } from 'lucide-react';
import { Button, InlineConfirm, Select, StatusBadge } from '../../components/ui';
import type { AdminUserSummary, PlatformRole } from '../../shared/admin-types';
import type { useDirectorioUsuarios } from './SuperAdminUsersTab';
import { ADMIN_ROLE_OPTIONS } from './adminFormatters';

interface AdminUserRoleControlProps {
  user: AdminUserSummary;
  currentRole: PlatformRole;
  isMutating: boolean;
  idPrefix?: string;
  onChangeUserRole: (userId: string, nextRole: PlatformRole) => void;
}

export function AdminUserRoleControl({
  user, currentRole, isMutating, idPrefix, onChangeUserRole
}: AdminUserRoleControlProps) {
  const selectId = `${idPrefix ? `${idPrefix}-` : ''}role-select-${user.id}`;
  const [pendingRole, setPendingRole] = useState<PlatformRole | null>(null);
  const [submittedPendingRole, setSubmittedPendingRole] = useState(false);
  const selectRef = useRef<HTMLDivElement>(null);
  const pendingRoleLabel = pendingRole
    ? ADMIN_ROLE_OPTIONS.find((opt) => opt.value === pendingRole)?.label ?? pendingRole
    : '';

  useEffect(() => {
    if (submittedPendingRole && !isMutating) {
      setSubmittedPendingRole(false);
      setPendingRole(null);
    }
  }, [submittedPendingRole, isMutating]);

  const cancelPendingRole = () => {
    if (isMutating) return;
    setSubmittedPendingRole(false);
    setPendingRole(null);
    requestAnimationFrame(() => selectRef.current?.querySelector('select')?.focus());
  };

  return (
    <div ref={selectRef} className="space-y-1.5">
      <label htmlFor={selectId} className="visually-hidden">
        Nivel de acceso para {user.email}
      </label>
      <Select
        size="sm"
        id={selectId}
        disabled={isMutating}
        title={isMutating ? 'Actualización de usuario en curso...' : undefined}
        value={pendingRole ?? currentRole}
        onChange={(e) => {
          const nextRole = e.target.value as PlatformRole;
          setPendingRole(nextRole === currentRole ? null : nextRole);
        }}
        className="text-[11px] font-semibold"
      >
        {ADMIN_ROLE_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </Select>
      {pendingRole && (
        <InlineConfirm
          tone="primary"
          busy={isMutating}
          message={`¿Asignar rol ${pendingRoleLabel}?`}
          cancelLabel="Cancelar"
          confirmLabel={isMutating ? 'Guardando...' : 'Confirmar'}
          ariaLabel={`Confirmar cambio de rol para ${user.email}`}
          onCancel={cancelPendingRole}
          onConfirm={() => {
            setSubmittedPendingRole(true);
            onChangeUserRole(user.id, pendingRole);
          }}
        />
      )}
    </div>
  );
}

interface AdminUserStatusControlProps {
  user: AdminUserSummary;
  isSuspended: boolean;
  isMutating: boolean;
  onToggleUserStatus: (userId: string, nextStatus: 'ACTIVO' | 'SUSPENDIDO') => void;
}

export function AdminUserStatusControl({
  user, isSuspended, isMutating, onToggleUserStatus
}: AdminUserStatusControlProps) {
  const [pendingStatus, setPendingStatus] = useState<'ACTIVO' | 'SUSPENDIDO' | null>(null);
  const [submittedPendingStatus, setSubmittedPendingStatus] = useState(false);
  const statusBtnRef = useRef<HTMLButtonElement>(null);
  const shouldRestoreFocusRef = useRef(false);
  const nextStatus: 'ACTIVO' | 'SUSPENDIDO' = isSuspended ? 'ACTIVO' : 'SUSPENDIDO';

  useEffect(() => {
    if (submittedPendingStatus && !isMutating) {
      setSubmittedPendingStatus(false);
      shouldRestoreFocusRef.current = true;
      setPendingStatus(null);
    }
  }, [submittedPendingStatus, isMutating]);

  useEffect(() => {
    if (!pendingStatus && shouldRestoreFocusRef.current) {
      shouldRestoreFocusRef.current = false;
      statusBtnRef.current?.focus();
    }
  }, [pendingStatus]);

  const cancelPendingStatus = () => {
    if (isMutating) return;
    shouldRestoreFocusRef.current = true;
    setSubmittedPendingStatus(false);
    setPendingStatus(null);
  };

  if (pendingStatus) {
    return (
      <InlineConfirm
        tone={pendingStatus === 'SUSPENDIDO' ? 'danger' : 'primary'}
        busy={isMutating}
        message={
          pendingStatus === 'SUSPENDIDO'
            ? `¿Suspender a ${user.email}?`
            : `¿Reactivar a ${user.email}?`
        }
        cancelLabel="Cancelar"
        confirmLabel={isMutating ? 'Aplicando...' : 'Confirmar'}
        ariaLabel={`Confirmar cambio de estado para ${user.email}`}
        onCancel={cancelPendingStatus}
        onConfirm={() => {
          setSubmittedPendingStatus(true);
          onToggleUserStatus(user.id, pendingStatus);
        }}
        className="max-w-[240px] justify-end"
      />
    );
  }

  return (
    <Button
      ref={statusBtnRef}
      size="sm"
      variant={isSuspended ? 'export-outline' : 'danger-outline'}
      disabled={isMutating}
      loading={isMutating}
      title={isMutating ? 'Actualización de usuario en curso...' : undefined}
      onClick={() => setPendingStatus(nextStatus)}
      leftIcon={
        isSuspended
          ? <RotateCcw className="w-3 h-3" aria-hidden="true" />
          : <Ban className="w-3 h-3" aria-hidden="true" />
      }
      className="text-[11px] font-bold"
    >
      {isSuspended ? 'Reactivar' : 'Suspender'}
      <span className="visually-hidden"> a {user.fullName}</span>
    </Button>
  );
}

export function filaUsuario(
  user: AdminUserSummary,
  { mutatingUserId, openQuotaModal, canManageQuotas }: ReturnType<typeof useDirectorioUsuarios>,
  layout: 'mobile' | 'table'
) {
  const { id, fullName, email, workspaceId, workspaceName } = user;
  const isMutating = mutatingUserId === id;
  const isSuspended = user.status === 'SUSPENDIDO';
  const currentRole: PlatformRole = user.platformRole || (user.isSuperAdmin ? 'SUPERADMIN' : 'NONE');
  const workspaceLabel = workspaceName || `Despacho — ${fullName}`;
  const status = (
    <StatusBadge
      tone={isSuspended ? 'red' : 'emerald'}
      icon={isSuspended ? <Ban className="w-3 h-3" aria-hidden="true" /> : <CheckCircle className="w-3 h-3" aria-hidden="true" />}
    >
      {user.status}
    </StatusBadge>
  );
  const quotaTitle = canManageQuotas ? 'Editar plan y cuota del despacho' : 'Consultar plan y cuota del despacho (solo lectura)';
  const quota = workspaceId && (
    <Button
      size="sm"
      variant="secondary"
      onClick={(e) => openQuotaModal({ userId: id, fullName, email, workspaceId, workspaceName }, e.currentTarget)}
      title={layout === 'table' ? quotaTitle : undefined}
      leftIcon={<Gauge className="w-3 h-3" aria-hidden="true" />}
      className="border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px]"
    >
      {canManageQuotas ? 'Plan / Cuota' : 'Ver Cuota'}{layout === 'table' && <span className="visually-hidden"> de {fullName}</span>}
    </Button>
  );
  return { isMutating, isSuspended, currentRole, workspaceLabel, status, quota };
}
