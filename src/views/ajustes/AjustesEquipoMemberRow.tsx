import { HelpCircle } from 'lucide-react';
import { Select, StatusBadge, type BadgeTone } from '../../components/ui';
import type { Company } from '../../shared/types';
import { DESPACHO_ROLE_LABELS, DESPACHO_ROLES, type DespachoRole, type WorkspaceMemberRecord } from '../../shared/types/despacho-rbac.types';
import { EmpresasDeMiembro } from './EmpresasDeMiembro';
import { AccionesMiembro } from './AccionesMiembro';

export const MEMBER_STATUS_TONE: Record<WorkspaceMemberRecord['status'], BadgeTone> = {
  ACTIVO: 'emerald',
  INVITADO: 'amber',
  REVOCADO: 'red'
};

export const MEMBER_STATUS_LABEL: Record<WorkspaceMemberRecord['status'], string> = {
  ACTIVO: 'Activo',
  INVITADO: 'Pendiente de ingreso',
  REVOCADO: 'Revocado'
};

export function resolveActiveRoleLabel(role: DespachoRole | 'OWNER' | null): string {
  if (!role) return 'Verificando permisos...';
  if (role === 'OWNER') return 'Titular del Despacho';
  return DESPACHO_ROLE_LABELS[role];
}

export function buildAccessInstructions(email: string, role: DespachoRole): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://librepaq.com';
  return `Hola, ya quedó autorizado tu acceso en LibrePaq Pro ERP (${DESPACHO_ROLE_LABELS[role]}).\nIngresa a ${origin} e inicia sesión (o crea tu cuenta) usando exactamente este correo: ${email}`;
}

export function AjustesEquipoRoleGuide() {
  return (
    <details className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-700">
      <summary className="cursor-pointer font-semibold text-slate-800 inline-flex items-center gap-1.5 select-none">
        <HelpCircle className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
        ¿Qué puede hacer cada rol en el despacho?
      </summary>
      <ul className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-700 pl-1">
        <li><strong>Socio:</strong> Control total, administración de equipo y configuración fiscal.</li>
        <li><strong>Contador:</strong> Operación contable y fiscal completa (pólizas, catálogo, CFDIs, DIOT y cierre).</li>
        <li><strong>Auxiliar:</strong> Captura de pólizas y carga de CFDIs del periodo abierto.</li>
        <li><strong>Cliente (Solo lectura):</strong> Consulta de reportes, pólizas, XML y exportación Excel/PDF sin editar.</li>
      </ul>
    </details>
  );
}

export interface AjustesEquipoMemberRowProps {
  variant: 'table' | 'card';
  member: WorkspaceMemberRecord;
  companies: Company[];
  canManageTeam: boolean;
  isEditing: boolean;
  editingCompanyIds: string[];
  setEditingCompanyIds: (ids: string[]) => void;
  onStartEditCompanies: (member: WorkspaceMemberRecord, assignedIds: string[]) => void;
  onCancelEditCompanies: () => void;
  onSaveCompanies: (memberId: string, companyIds: string[]) => void;
  isSavingCompanies: boolean;
  onChangeRole: (memberId: string, role: DespachoRole) => void;
  isChangingRole: boolean;
  confirmRevokeId: string | null;
  setConfirmRevokeId: (id: string | null) => void;
  onConfirmRevoke: (memberId: string) => void;
  isRevoking: boolean;
  copiedMemberId: string | null;
  onCopyInstructions: (member: WorkspaceMemberRecord) => void;
}

export function AjustesEquipoMemberRow(props: AjustesEquipoMemberRowProps) {
  const { variant, member: m, canManageTeam, isChangingRole, onChangeRole } = props;
  const isRevoked = m.status === 'REVOCADO';

  const roleSelect = (
    <Select
      size="sm"
      aria-label={`Rol de ${m.email}`}
      disabled={!canManageTeam || isRevoked || isChangingRole}
      value={m.role}
      onChange={(e) => onChangeRole(m.id, e.target.value as DespachoRole)}
      containerClassName="w-full sm:w-auto sm:min-w-[235px] max-w-full"
      className="font-medium text-slate-800 pr-8"
    >
      {DESPACHO_ROLES.map((r) => (
        <option key={r} value={r}>
          {DESPACHO_ROLE_LABELS[r]}
        </option>
      ))}
    </Select>
  );

  const companiesControl = <EmpresasDeMiembro {...props} />;

  const actionsControl = <AccionesMiembro {...props} />;

  if (variant === 'card') {
    return (
      <li className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <span className="font-semibold text-slate-900 break-all">{m.email}</span>
          <StatusBadge tone={MEMBER_STATUS_TONE[m.status]}>
            {MEMBER_STATUS_LABEL[m.status]}
          </StatusBadge>
        </div>
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold text-slate-600">Rol</span>
          {roleSelect}
        </div>
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold text-slate-600">Empresas visibles</span>
          {companiesControl}
        </div>
        <div className="pt-2 border-t border-slate-200 flex justify-end">{actionsControl}</div>
      </li>
    );
  }

  return (
    <tr className="align-top">
      <td className="py-2.5 px-3 font-medium text-slate-900">{m.email}</td>
      <td className="py-2.5 px-3 whitespace-nowrap">
        <StatusBadge tone={MEMBER_STATUS_TONE[m.status]}>
          {MEMBER_STATUS_LABEL[m.status]}
        </StatusBadge>
      </td>
      <td className="py-2.5 px-3">{roleSelect}</td>
      <td className="py-2.5 px-3">{companiesControl}</td>
      <td className="py-2.5 px-3 text-right">{actionsControl}</td>
    </tr>
  );
}
