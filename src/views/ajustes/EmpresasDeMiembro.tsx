import { Building2 } from 'lucide-react';
import { Button, Checkbox, StatusBadge } from '../../components/ui';
import type { AjustesEquipoMemberRowProps } from './AjustesEquipoMemberRow';
import { c218, c23 } from '../../components/ui/cls';

export function EmpresasDeMiembro({
  member: m, companies, canManageTeam, isEditing, editingCompanyIds, setEditingCompanyIds,
  onStartEditCompanies, onCancelEditCompanies, onSaveCompanies, isSavingCompanies
}: AjustesEquipoMemberRowProps) {
  const assignedIds = (m.companyAccess ?? []).map((a) => a.companyId);
  const assignedCompanies = companies.filter((c) => assignedIds.includes(c.id));
  const isRevoked = m.status === 'REVOCADO';
  const toggleEditingCompany = (companyId: string) => {
    setEditingCompanyIds(
      editingCompanyIds.includes(companyId)
        ? editingCompanyIds.filter((id) => id !== companyId)
        : [...editingCompanyIds, companyId]
    );
  };
  return isEditing ? (
    <fieldset className="space-y-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50/70">
      <legend className="text-[11px] font-bold text-slate-700 px-1">
        Empresas autorizadas para {m.email}
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {companies.map((c) => (
          <Checkbox
            key={c.id}
            checked={editingCompanyIds.includes(c.id)}
            onChange={() => toggleEditingCompany(c.id)}
            containerClassName="inline-flex! items-center! gap-1.5! py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white hover:border-blue-300"
            className="mt-0!"
            label={
              <span className="inline-flex items-center gap-1 text-[11px]">
                <span className={c218}>{c.rfc}</span>
                <span className="text-slate-600 font-normal truncate max-w-[140px]">· {c.name}</span>
              </span>
            }
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <Button
          variant="primary"
          size="sm"
          disabled={!canManageTeam || isSavingCompanies || (m.role === 'CLIENTE_LECTURA' && editingCompanyIds.length === 0)}
          loading={isSavingCompanies}
          title={
            m.role === 'CLIENTE_LECTURA' && editingCompanyIds.length === 0
              ? 'Selecciona al menos una empresa para Cliente Solo Lectura'
              : undefined
          }
          onClick={() => onSaveCompanies(m.id, editingCompanyIds)}
          className="text-[11px] font-bold"
        >
          {isSavingCompanies ? 'Guardando...' : 'Guardar'}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={onCancelEditCompanies}
          className="text-[11px]"
        >
          Cancelar
        </Button>
      </div>
      {m.role === 'CLIENTE_LECTURA' && editingCompanyIds.length === 0 && (
        <p className="text-[11px] text-amber-800 font-medium">
          Cliente Solo Lectura requiere al menos 1 empresa asignada.
        </p>
      )}
    </fieldset>
  ) : (
    <div className="space-y-1">
      <button
        type="button"
        aria-expanded={isEditing}
        disabled={!canManageTeam || isRevoked}
        title={
          !canManageTeam
            ? 'Solo el Titular o un Socio puede modificar empresas asignadas'
            : isRevoked
            ? 'Usuario revocado'
            : 'Editar empresas visibles'
        }
        onClick={() => onStartEditCompanies(m, assignedIds)}
        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-800 hover:underline disabled:text-slate-600 disabled:no-underline disabled:cursor-not-allowed cursor-pointer"
      >
        <Building2 className={c23} aria-hidden="true" />
        <span>
          {assignedIds.length === 0
            ? 'Todas las empresas'
            : `${assignedIds.length} empresa(s) asignada(s)`}
        </span>
      </button>
      {assignedCompanies.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {assignedCompanies.slice(0, 3).map((c) => (
            <span key={c.id} title={`${c.rfc} · ${c.name}`}>
              <StatusBadge tone="slate" shape="tag">
                {c.rfc}
              </StatusBadge>
            </span>
          ))}
          {assignedCompanies.length > 3 && (
            <StatusBadge tone="slate" shape="tag">
              +{assignedCompanies.length - 3}
            </StatusBadge>
          )}
        </div>
      )}
    </div>
  );
}
