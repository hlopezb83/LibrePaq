import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { checkIsSuperAdmin, useAuth } from '../../context/AuthContext';
import { useCompany } from '../../context/CompanyContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useSupportSession } from '../../lib/support-impersonation';
import { workspaceRbacClient } from '../../lib/workspace-rbac-client';
import type { Company } from '../../shared/types';
import { DESPACHO_ROLE_LABELS, type DespachoRole, type WorkspaceMemberRecord } from '../../shared/types/despacho-rbac.types';
import { buildAccessInstructions } from './AjustesEquipoMemberRow';
import { filterCompaniesForWorkspace, maskAuditLogsForReadOnlyClient, resolveWorkspaceIdForCompany } from './ajustesEquipoHelpers';
import { EquipoDespacho } from './EquipoDespacho';

export interface AjustesEquipoTabProps {
  activeCompany: Company | null;
  companies: Company[];
  toast: {
    success: (msg: string, description?: string) => void;
    error: (msg: string, description?: string) => void;
    warning?: (msg: string, description?: string) => void;
    info?: (msg: string, description?: string) => void;
  };
}

export function useEquipoDespacho({ activeCompany, companies, toast }: AjustesEquipoTabProps) {
  const { user, session, isGuest, hasAdminAccess } = useAuth();
  const isAuthenticated = Boolean(user && (session || isGuest));
  const supportSession = useSupportSession();
  const isSupportImpersonation = Boolean(supportSession && (hasAdminAccess || checkIsSuperAdmin(user)));
  const { workspace, isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole } = useCompany();
  const queryClient = useQueryClient();
  const { copiedKey, copy } = useCopyToClipboard<string>(2200);
  const inviteLock = useSubmitLock();

  const ownWorkspaceId = !isAuthenticated ? '' : (workspace?.id || (user ? `ws_${user.id.slice(0, 8)}` : ''));
  const workspaceId = !isAuthenticated ? '' : resolveWorkspaceIdForCompany(activeCompany, ownWorkspaceId);
  const workspaceCompanies = useMemo(
    () => filterCompaniesForWorkspace(companies, workspaceId, ownWorkspaceId),
    [companies, workspaceId, ownWorkspaceId]
  );
  const isReadOnlyClientRole = effectiveCompanyRole === 'CLIENTE_LECTURA' || isReadOnlyClient;
  const canManageTeam = !isReadOnlySupportMode && !isSupportImpersonation && (effectiveCompanyRole === 'OWNER' || effectiveCompanyRole === 'SOCIO');

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<DespachoRole>('CONTADOR');
  const [inviteCompanyIds, setInviteCompanyIds] = useState<string[]>([]);
  useEffect(() => {
    setInviteCompanyIds([]);
    setEditingMemberId(null);
  }, [workspaceId]);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editingCompanyIds, setEditingCompanyIds] = useState<string[]>([]);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [lastAuthorized, setLastAuthorized] = useState<{ email: string; role: DespachoRole } | null>(null);

  const { data: members = [], isLoading: membersLoading, isError: membersIsError, error: membersError, refetch: refetchMembers } = useQuery({
    queryKey: ['workspace-members', workspaceId],
    queryFn: () => workspaceRbacClient.listWorkspaceMembers(workspaceId),
    enabled: isAuthenticated && Boolean(workspaceId) && !isReadOnlyClientRole
  });

  const { data: auditLogs = [], isLoading: auditLoading, isError: auditIsError, error: auditError, refetch: refetchAudit } = useQuery({
    queryKey: ['company-audit-logs', activeCompany?.id],
    queryFn: () => workspaceRbacClient.listCompanyAuditLogs(activeCompany!.id, 60),
    enabled: isAuthenticated && Boolean(activeCompany?.id)
  });

  const refreshMembers = () => void queryClient.invalidateQueries({ queryKey: ['workspace-members', workspaceId] });

  const inviteMutation = useMutation({
    mutationFn: () => workspaceRbacClient.inviteWorkspaceMember({
      workspaceId, email: inviteEmail.trim().toLowerCase(), role: inviteRole,
      companyIds: inviteCompanyIds.length > 0 ? inviteCompanyIds : undefined
    }),
    onSuccess: (created) => {
      toast.success(`Acceso autorizado para ${created.email} (${DESPACHO_ROLE_LABELS[created.role]})`);
      setLastAuthorized({ email: created.email, role: created.role });
      setInviteEmail(''); setInviteCompanyIds([]); refreshMembers();
    },
    onError: (err: unknown) => toast.error(toFriendlyErrorMessage(err, 'No se pudo autorizar el acceso al miembro.'))
  });

  const roleMutation = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: DespachoRole }) => workspaceRbacClient.updateWorkspaceMemberRole(workspaceId, memberId, role),
    onSuccess: (u) => { toast.success(`Rol actualizado para ${u.email}: ${DESPACHO_ROLE_LABELS[u.role]}`); refreshMembers(); },
    onError: (err: unknown) => toast.error(toFriendlyErrorMessage(err, 'No se pudo actualizar el rol del miembro.'))
  });

  const revokeMutation = useMutation({
    mutationFn: (memberId: string) => workspaceRbacClient.revokeWorkspaceMember(workspaceId, memberId),
    onSuccess: (r) => { setConfirmRevokeId(null); toast.success(`Acceso revocado para ${r.email}`); refreshMembers(); },
    onError: (err: unknown) => toast.error(toFriendlyErrorMessage(err, 'No se pudo revocar el acceso del miembro.'))
  });

  const accessMutation = useMutation({
    mutationFn: ({ memberId, companyIds }: { memberId: string; companyIds: string[] }) => workspaceRbacClient.assignCompanyAccess({ workspaceId, memberId, companyIds }),
    onSuccess: () => { toast.success('Empresas visibles actualizadas'); setEditingMemberId(null); refreshMembers(); },
    onError: (err: unknown) => toast.error(toFriendlyErrorMessage(err, 'No se pudieron actualizar las empresas visibles.'))
  });

  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const isInviteBlockedMissingCompanies = inviteRole === 'CLIENTE_LECTURA' && inviteCompanyIds.length === 0;

  const handleInviteSubmit = (e: FormEvent) => {
    e.preventDefault();
    const warn = toast.warning ?? toast.error;
    if (!EMAIL_REGEX.test(inviteEmail.trim())) {
      warn('Correo electrónico no válido', 'Ejemplo: nombre@despacho.mx.');
      return;
    }
    if (isInviteBlockedMissingCompanies) {
      warn('Selecciona al menos una empresa', 'El rol Cliente Solo Lectura requiere acceso asignado.');
      return;
    }
    void inviteLock.runLocked(async () => {
      try {
        await inviteMutation.mutateAsync();
      } catch {
        // Error toast already handled by inviteMutation.onError
      }
    });
  };

  const handleCopyInstructions = (email: string, role: DespachoRole, key: string) => {
    void copy(buildAccessInstructions(email, role), key).then((ok) => {
      if (ok) toast.success(`Instrucciones de acceso copiadas para ${email}`);
      else toast.error('No se pudo copiar las instrucciones al portapapeles.');
    });
  };

  const visibleAuditLogs = useMemo(
    () => (isReadOnlyClientRole ? maskAuditLogsForReadOnlyClient(auditLogs, user?.email) : auditLogs),
    [auditLogs, isReadOnlyClientRole, user?.email]
  );

  const sharedRowProps = {
    companies: workspaceCompanies, canManageTeam, editingCompanyIds, setEditingCompanyIds, confirmRevokeId, setConfirmRevokeId,
    onStartEditCompanies: (mem: WorkspaceMemberRecord, ids: string[]) => { setEditingMemberId(mem.id); setEditingCompanyIds(ids); },
    onCancelEditCompanies: () => setEditingMemberId(null),
    onSaveCompanies: (memberId: string, companyIds: string[]) => accessMutation.mutate({ memberId, companyIds }),
    isSavingCompanies: accessMutation.isPending,
    onChangeRole: (memberId: string, role: DespachoRole) => {
      const target = members.find((mem) => mem.id === memberId);
      if (role === 'CLIENTE_LECTURA' && (!target || (target.companyAccess?.length ?? 0) === 0)) {
        (toast.warning ?? toast.error)(
          'Asigna al menos una empresa',
          'Selecciona acceso antes de cambiarlo a Cliente Solo Lectura.'
        );
        if (target) {
          setEditingMemberId(target.id);
          setEditingCompanyIds([]);
        }
        return;
      }
      roleMutation.mutate({ memberId, role });
    },
    isChangingRole: roleMutation.isPending,
    onConfirmRevoke: (memberId: string) => revokeMutation.mutate(memberId),
    isRevoking: revokeMutation.isPending,
    copiedMemberId: copiedKey,
    onCopyInstructions: (mem: WorkspaceMemberRecord) => handleCopyInstructions(mem.email, mem.role, mem.id)
  };

  return {
    activeCompany, isSupportImpersonation, effectiveCompanyRole, copiedKey,
    fiscalOwner: isAuthenticated && !isGuest && !hasAdminAccess && canManageTeam &&
      !isReadOnlyClientRole && effectiveCompanyRole==='OWNER' ? user?.id : undefined,
    workspaceCompanies, isReadOnlyClientRole, canManageTeam, inviteEmail, setInviteEmail,
    inviteRole, setInviteRole, inviteCompanyIds, setInviteCompanyIds, editingMemberId,
    lastAuthorized, members, membersLoading, membersIsError, membersError, refetchMembers,
    auditLoading, auditIsError, auditError, refetchAudit, inviteMutation,
    isInviteBlockedMissingCompanies, handleInviteSubmit, handleCopyInstructions,
    visibleAuditLogs, sharedRowProps
  };
}

export function AjustesEquipoTab(props: AjustesEquipoTabProps) {
  const estado = useEquipoDespacho(props);
  return <EquipoDespacho {...estado} />;
}
