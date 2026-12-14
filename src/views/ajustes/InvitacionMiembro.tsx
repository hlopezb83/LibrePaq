import { UserPlus } from 'lucide-react';
import { Button, Checkbox, FormField, Input, Select } from '../../components/ui';
import { DESPACHO_ROLE_LABELS, DESPACHO_ROLES, type DespachoRole } from '../../shared/types/despacho-rbac.types';
import type { useEquipoDespacho } from './AjustesEquipoTab';

type Estado = ReturnType<typeof useEquipoDespacho>;

type Props = {
  estado: Estado;
};

export function InvitacionMiembro({
  estado
}: Props) {
  const {
    workspaceCompanies, canManageTeam, inviteEmail, setInviteEmail, inviteRole, setInviteRole,
    inviteCompanyIds, setInviteCompanyIds, inviteMutation, isInviteBlockedMissingCompanies,
    handleInviteSubmit
  } = estado;
  return (
    <>
      <form noValidate onSubmit={handleInviteSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-200">
        <FormField htmlFor="rbac-invite-email" label="Correo del colaborador o cliente" className="md:col-span-5">
          <Input id="rbac-invite-email" name="inviteEmail" type="email" autoComplete="email" spellCheck={false} required disabled={!canManageTeam || inviteMutation.isPending} value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="auxiliar@despacho.mx" />
        </FormField>
        <FormField htmlFor="rbac-invite-role" label="Rol asignado" className="md:col-span-4">
          <Select id="rbac-invite-role" disabled={!canManageTeam || inviteMutation.isPending} value={inviteRole} onChange={(e) => setInviteRole(e.target.value as DespachoRole)}>
            {DESPACHO_ROLES.map((r) => (<option key={r} value={r}>{DESPACHO_ROLE_LABELS[r]}</option>))}
          </Select>
        </FormField>
        <div className="md:col-span-3 flex items-end">
          <Button
            type="submit"
            variant="primary"
            className="w-full"
            disabled={!canManageTeam || inviteMutation.isPending || isInviteBlockedMissingCompanies}
            loading={inviteMutation.isPending}
            title={!canManageTeam ? 'Solo el Titular o un Socio puede autorizar accesos' : isInviteBlockedMissingCompanies ? 'Selecciona al menos una empresa para Cliente Solo Lectura' : undefined}
            leftIcon={<UserPlus className="w-4 h-4" aria-hidden="true" />}
          >
            {inviteMutation.isPending ? 'Guardando...' : 'Autorizar acceso'}
          </Button>
        </div>

        {workspaceCompanies.length > 0 && canManageTeam && (
          <fieldset className="md:col-span-12 space-y-1.5 pt-1">
            <legend className="text-[11px] font-semibold text-slate-600 mb-1">
              {inviteRole === 'CLIENTE_LECTURA'
                ? 'Empresas visibles (obligatorio seleccionar al menos 1 empresa para Cliente Solo Lectura):'
                : 'Empresas visibles (si no marcas ninguna, tendrá acceso a todas):'}
            </legend>
            <div className="flex flex-wrap items-center gap-2">
              {workspaceCompanies.map((c) => (
                <Checkbox
                  key={c.id}
                  checked={inviteCompanyIds.includes(c.id)}
                  onChange={() => setInviteCompanyIds((prev) => (prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]))}
                  containerClassName="inline-flex! items-center! gap-1.5! py-1.5 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:border-blue-300"
                  className="mt-0!"
                  label={
                    <span className="inline-flex items-center gap-1 text-[11px]">
                      <span className="font-mono font-semibold text-slate-800">{c.rfc}</span>
                      <span className="text-slate-600 font-normal truncate max-w-[160px]">· {c.name}</span>
                    </span>
                  }
                />
              ))}
            </div>
          </fieldset>
        )}
      </form>
    </>
  );
}
