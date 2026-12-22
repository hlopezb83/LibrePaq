import { Check, Copy, Info, RefreshCw, ShieldCheck, UserPlus, Users } from 'lucide-react';
import { AlertBanner, Button, EmptyState, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { DESPACHO_ROLE_LABELS } from '../../shared/types/despacho-rbac.types';
import { AjustesBitacoraCard } from './AjustesBitacoraCard';
import { AjustesEquipoMemberRow, AjustesEquipoRoleGuide, resolveActiveRoleLabel } from './AjustesEquipoMemberRow';
import type { useEquipoDespacho } from './AjustesEquipoTab';
import { PermisosExpediente } from './PermisosExpediente';
import { InvitacionMiembro } from './InvitacionMiembro';

export function EquipoDespacho(estado: ReturnType<typeof useEquipoDespacho>) {
  const {
    activeCompany, isSupportImpersonation, effectiveCompanyRole, copiedKey,
    isReadOnlyClientRole, canManageTeam, editingMemberId, lastAuthorized, members,
    membersLoading, membersIsError, membersError, refetchMembers, auditLoading, auditIsError,
    auditError, refetchAudit, handleCopyInstructions, visibleAuditLogs, sharedRowProps
  } = estado;

  return (
    <section className="space-y-5">
      <SectionCard
        as="div"
        title="Equipo del Despacho y Permisos por Empresa"
        subtitle="Autoriza contadores, auxiliares o clientes de solo lectura y delimita qué empresas pueden consultar por RFC."
        icon={<ShieldCheck className="w-5 h-5" aria-hidden="true" />}
        actions={
          <StatusBadge tone="slate">
            Rol activo: {resolveActiveRoleLabel(effectiveCompanyRole)}
          </StatusBadge>
        }
        bodyClassName="space-y-4"
      >

        <AjustesEquipoRoleGuide />

        {isSupportImpersonation ? (
          <AlertBanner tone="warning">
            Modo soporte de solo lectura: la autorización de colaboradores y cambios de permisos están deshabilitados.
          </AlertBanner>
        ) : isReadOnlyClientRole ? (
          <AlertBanner tone="info" icon={<Info className="w-4 h-4" aria-hidden="true" />}>
            Acceso Cliente Solo Lectura: la administración del equipo y autorizaciones corresponde al Titular o Socio del despacho.
          </AlertBanner>
        ) : (
          <>
            {!canManageTeam && (
              <AlertBanner tone="info" icon={<Info className="w-4 h-4" aria-hidden="true" />}>
                Tu rol actual no permite autorizar colaboradores, cambiar roles ni revocar accesos. Estas acciones corresponden al Titular del Despacho o a un Socio.
              </AlertBanner>
            )}

            <InvitacionMiembro estado={estado} />

            <p className="text-[11px] text-slate-600">
              Nota: LibrePaq Pro no envía correo automático al autorizar. Comparte el enlace <span className="font-mono font-semibold text-slate-800">{typeof window !== 'undefined' ? window.location.origin : 'https://librepaq.com'}</span> para que la persona active su acceso iniciando sesión con ese mismo correo.
            </p>

            {lastAuthorized && (
              <AlertBanner
                tone="success"
                action={
                  <Button
                    variant="export-outline"
                    size="sm"
                    leftIcon={copiedKey === 'last-authorized' ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => handleCopyInstructions(lastAuthorized.email, lastAuthorized.role, 'last-authorized')}
                  >
                    {copiedKey === 'last-authorized' ? 'Instrucciones copiadas' : 'Copiar enlace e instrucciones'}
                  </Button>
                }
              >
                <strong>Acceso autorizado para {lastAuthorized.email}</strong> ({DESPACHO_ROLE_LABELS[lastAuthorized.role]}). Pídele iniciar sesión con ese correo en <span className="font-mono font-semibold">{typeof window !== 'undefined' ? window.location.origin : 'https://librepaq.com'}</span>.
              </AlertBanner>
            )}
          </>
        )}
      </SectionCard>

      <SectionCard
        as="div"
        headingLevel="h3"
        title={`Miembros del Despacho${!isReadOnlyClientRole ? ` (${members.length})` : ''}`}
        icon={<Users className="w-4 h-4" aria-hidden="true" />}
        iconTone="slate"
        bodyClassName="mt-3 space-y-3"
      >
        {isReadOnlyClientRole ? (
          <p role="status" className="text-xs text-slate-600 p-3 rounded-xl bg-slate-50 border border-slate-200">
            Por seguridad del despacho, el listado de colaboradores y permisos no está visible para el rol Cliente Solo Lectura.
          </p>
        ) : membersIsError ? (
          <AlertBanner
            tone="danger"
            action={
              <Button variant="danger" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />} onClick={() => void refetchMembers()}>
                Reintentar
              </Button>
            }
          >
            {toFriendlyErrorMessage(membersError, 'Error al cargar los miembros del despacho.')}
          </AlertBanner>
        ) : membersLoading ? (
          <p role="status" aria-live="polite" aria-busy="true" className="text-xs text-slate-600">Cargando miembros del despacho...</p>
        ) : members.length === 0 ? (
          <EmptyState
            variant="dashed"
            tone="slate"
            icon={<Users className="w-5 h-5" aria-hidden="true" />}
            title="Sin colaboradores autorizados"
            description="Aún no hay colaboradores ni clientes autorizados en este despacho."
            actions={
              canManageTeam ? (
                <Button variant="primary" size="sm" leftIcon={<UserPlus className="w-3.5 h-3.5" aria-hidden="true" />} onClick={() => document.getElementById('rbac-invite-email')?.focus()}>
                  Autorizar primer colaborador
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <ul className="md:hidden space-y-3">
              {members.map((m) => (
                <AjustesEquipoMemberRow key={m.id} variant="card" member={m} isEditing={editingMemberId === m.id} {...sharedRowProps} />
              ))}
            </ul>
            <TableShell
              caption="Miembros autorizados y permisos por empresa del despacho"
              stickyHeader
              className="hidden md:block rounded-xl border border-slate-200"
              tableClassName="text-xs"
            >
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th scope="col" className="py-2 px-3 font-semibold">Correo</th>
                  <th scope="col" className="py-2 px-3 font-semibold">Estatus</th>
                  <th scope="col" className="py-2 px-3 font-semibold">Rol</th>
                  <th scope="col" className="py-2 px-3 font-semibold">Empresas</th>
                  <th scope="col" className="py-2 px-3 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <AjustesEquipoMemberRow key={m.id} variant="table" member={m} isEditing={editingMemberId === m.id} {...sharedRowProps} />
                ))}
              </tbody>
            </TableShell>
          </>
        )}
      </SectionCard>

      {estado.fiscalOwner && activeCompany && !membersLoading && !membersIsError &&
        <PermisosExpediente key={JSON.stringify([estado.fiscalOwner,activeCompany.id,members])}
          company={activeCompany} members={members} />}
      <AjustesBitacoraCard activeCompany={activeCompany} auditLogs={visibleAuditLogs} isLoading={auditLoading} isError={auditIsError} error={auditError} onRefresh={() => void refetchAudit()} />
    </section>
  );
}
