import { useState } from 'react';
import { AlertBanner, Button, SectionCard } from '../../components/ui';
import { manageFiscalTeam } from '../../lib/fiscal-dossier';
import type { FiscalChange, FiscalTeam } from '../../shared/fiscal-dossier';
import type { Company } from '../../shared/types';
import type { WorkspaceMemberRecord } from '../../shared/types/despacho-rbac.types';

export function PermisosExpediente({ company,members }: {
  company: Pick<Company,'id'|'name'|'rfc'>;
  members: Pick<WorkspaceMemberRecord,'id'|'email'|'userId'|'status'>[];
}) {
  const [team,setTeam] = useState<FiscalTeam>();
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  async function update(change?: FiscalChange) {
    setBusy(true);
    setNotice('');
    try {
      const result = await manageFiscalTeam(company.id,change);
      setTeam(result);
      if (change) setNotice(change.allow ? 'Acceso autorizado para esta empresa.' : 'Acceso retirado para esta empresa.');
    } catch {
      setTeam(undefined);
      setNotice('No se pudo confirmar el acceso. Actualiza los permisos y revisa la asignación del colaborador.');
    } finally { setBusy(false); }
  }
  const visible = team?.members.flatMap(row=>{
    const member=members.find(m=>m.id===row.id && m.userId===row.userId && m.status==='ACTIVO');
    return member ? [{...row,email:member.email}] : [];
  }) ?? [];
  return <SectionCard as="div" title="Permisos del expediente fiscal" bodyClassName="space-y-3"
    subtitle={company.name+' · '+company.rfc}
    actions={<Button size="sm" variant="secondary" disabled={busy} onClick={()=>update()}>
      {team ? 'Actualizar permisos' : 'Consultar permisos'}
    </Button>}>
    <p className="text-xs text-slate-700">Cada autorización se aplica sólo a esta empresa. El colaborador podrá consultar, descargar y adjuntar documentos.</p>
    {(busy || notice) && (
      <AlertBanner tone={notice.startsWith('No se pudo') ? 'danger' : 'info'} liveMode="status">
        {busy ? 'Consultando permisos…' : notice}
      </AlertBanner>
    )}
    {team && (team.verified ? <>
      <p className="text-xs font-medium text-emerald-800">Como titular del despacho tienes acceso al expediente y puedes aprobar revisiones.</p>
      {visible.length ? <ul className="divide-y divide-slate-200">
        {visible.map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 text-xs text-slate-700">
            <strong className="break-all text-slate-900">{row.email}</strong>
            <p>{row.authorized ? 'Con acceso' : 'Sin acceso'} · {row.canApprove ? 'Incluye aprobación de revisiones' : 'Sin aprobación de revisiones'}</p>
          </div>
          <Button size="sm" variant={row.authorized ? 'danger-outline' : 'primary'} disabled={busy}
            aria-label={(row.authorized ? 'Retirar acceso a ' : 'Autorizar expediente a ')+row.email}
            onClick={()=>update({id:row.id,userId:row.userId,allow:!row.authorized})}>
            {row.authorized ? 'Retirar acceso' : 'Autorizar expediente'}
          </Button>
        </li>)}
      </ul> : <p className="text-xs text-slate-600">Aún no hay colaboradores elegibles. Invita a un socio, contador o auxiliar, asígnale esta empresa y espera a que inicie sesión. Después actualiza los miembros y los permisos.</p>}
    </> : <p className="text-xs text-slate-600">La autorización por el titular requiere un despacho verificado. Solicita la verificación a soporte de LibrePaq.</p>)}
  </SectionCard>;
}
