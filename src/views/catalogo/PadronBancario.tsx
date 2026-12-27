import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { isCloudBackendActive } from '../../lib/cloud-session';
import { reviewAccess } from '../../lib/bank-review';
import { bankRegistry, type BankChange, type Registry, type RegistryAccount } from '../../lib/bank-registry';
import { AcreditacionBancaria } from './AcreditacionBancaria';
import { c147, c42 } from '../../components/ui/cls';

interface Props { company: string; name?: string; readOnly: boolean }

export function PadronBancario(props: Props) {
  const session = useOptionalCompany();
  const actor = [props.company, session?.actorId, session?.effectiveCompanyRole];
  if (!props.company || !isCloudBackendActive() || !session?.actorId || session.isRoleResolving ||
      session.activeCompanyId !== props.company || !session.effectiveCompanyRole || session.isReadOnlySupportMode) return null;
  return <Panel {...props} key={JSON.stringify(actor)} scope={actor} />;
}

function Panel({ company, name, readOnly, scope }: Props & { scope: unknown[] }) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const access = useQuery({ queryKey: ['erp27-access', ...scope], queryFn: () => reviewAccess(company),
    retry: false, gcTime: 0 });
  const allowed = access.isSuccess && !access.isFetching && access.data.bank && !access.data.legacy;
  const queryKey = ['bank-registry', ...scope];
  const query = useQuery({ queryKey, enabled: open && allowed, retry: false, gcTime: 0, queryFn: () => bankRegistry(company) });
  const save = useMutation({
    mutationFn: (change: BankChange) => bankRegistry(company, change),
    retry: false,
    onSuccess: async data => {
      qc.setQueryData(queryKey, data);
      await qc.invalidateQueries({ predicate: q => q.queryKey[0] !== 'bank-registry' && q.queryKey.includes(company) });
    }
  });
  if (!allowed) return null;
  return <section className="rounded-lg border border-slate-200 p-4 text-sm space-y-3">
    <button type="button" className="font-semibold text-indigo-800 underline underline-offset-4"
      aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Ocultar padrón bancario' : 'Revisar padrón bancario'}
    </button>
    {open && <>
      <div className={c147}>
        <strong>{name || 'Empresa seleccionada'}</strong>
        <Button type="button" size="sm" disabled={query.isFetching || save.isPending}
          onClick={() => { save.reset(); void query.refetch(); }}>Actualizar padrón</Button>
      </div>
      {query.isFetching && <p role="status">Consultando cuentas y permisos…</p>}
      {query.isError && <p role="alert">No se pudo consultar el padrón. Actualiza para verificar tus permisos.</p>}
      {save.isError && <p role="alert">{save.error.message} Verifica el resultado antes de repetir.</p>}
      {save.isSuccess && <p role="status">Cambio registrado en el padrón. Las pólizas anteriores se conservan.</p>}
      {query.isSuccess && <Contenido key={query.data.version} data={query.data}
        readOnly={readOnly || !query.data.canManage} pending={save.isPending || query.isFetching}
        onSave={change => save.mutate(change)} />}
    </>}
  </section>;
}

const labels = { suspended: 'Suspendida', accredited: 'Acreditada', unverified: 'Sin verificar' };
function ficha(row: RegistryAccount) {
  return row.generic ? 'Reservada para consulta histórica' : labels[row.status];
}

function Contenido({ data, pending, readOnly, onSave }: {
  data: Registry; pending: boolean; readOnly: boolean; onSave: (change: BankChange) => void
}) {
  const [target, setTarget] = useState<{ action: BankChange['action']; account?: RegistryAccount }>();
  return <>
    <p>{data.active ? 'Control activo. Solo se permiten bancos acreditados y vigentes.' :
      'Control inactivo. Puedes preparar el padrón antes de activarlo.'} Los auxiliares genéricos 001 y 002 quedan reservados al activar.</p>
    {readOnly && <p>Solo consulta. Los cambios requieren un contador autorizado en esta empresa.</p>}
    {!data.accounts.length && <p>Da de alta un auxiliar bancario por cuenta y moneda en el catálogo.</p>}
    <ul className={c42}>
      {data.accounts.map(a => <li key={a.accountId} className="py-2 flex flex-wrap gap-3 items-center">
        <div className="flex-1 min-w-44 break-words">
          <strong>{a.code} · {a.name} · {a.currency}</strong>
          <p>{ficha(a)} {a.bank && <>· {a.bank} •{a.last4} · desde {a.validFrom} {a.validTo && 'hasta ' + a.validTo}
            {a.bankId && ' · Origen LibreCarga'}</>}</p>
        </div>
        {!['MXN', 'USD'].includes(a.currency) && <p>Moneda fuera del alcance del padrón.</p>}
        {!readOnly && !a.generic && ['MXN', 'USD'].includes(a.currency) && <>
          <Button type="button" size="sm" disabled={pending} onClick={() => setTarget({ action: 'accredit', account: a })}>
            {a.status === 'accredited' ? 'Revisar vigencia' : 'Acreditar'}
          </Button>
          {a.status === 'accredited' && <Button type="button" size="sm" disabled={pending}
            onClick={() => setTarget({ action: 'suspend', account: a })}>Suspender</Button>}
        </>}
      </li>)}
    </ul>
    {!readOnly && !data.active && <Button type="button" size="sm" disabled={pending}
      onClick={() => setTarget({ action: 'activate' })}>Activar control bancario</Button>}
    {!readOnly && target && <AcreditacionBancaria key={target.action + target.account?.accountId} data={data}
      {...target} pending={pending} onSave={onSave} onClose={() => setTarget(undefined)} />}
  </>;
}
