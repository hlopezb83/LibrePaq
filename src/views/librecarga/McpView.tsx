import { useEffect, useState } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { showBridge } from '../../lib/librecarga/configuracion';
import { librePaqMcpUrl, mcpDecide, mcpDetail, mcpIssue, mcpRevoke, mcpStatus, requestError,
  type Decision, type McpDetail, type McpReceipt, type McpScope, type McpStatus } from '../../lib/librecarga/mcp';
import { McpEvidence, McpPlan } from './McpPlan';

const title = {
  journal: 'Póliza bancaria', link: 'Vínculo con póliza existente', review: 'Revisión de antecedentes',
  rebuild: 'Distribución en el libro reconstruido',
};
const action = { approve: 'Aprobada', reject: 'Rechazada', return: 'Devuelta para corrección' };
const when = (value: string) => new Date(value).toLocaleString('es-MX');
const settings = { retry: false, gcTime: 0, refetchOnWindowFocus: false };
type Context = { company: string; actor: string };
const route = '/integraciones/librecarga/mcp';
const friendly = (e: unknown) => e instanceof Error && e.name === 'Error' ? e.message : requestError('');

export function McpView() {
  const { mcp } = useSearch({ from: route });
  const { activeCompany, actorId, effectiveCompanyRole, isRoleResolving, isLoading, isReadOnlySupportMode, isReadOnlyClient } = useCompany();
  const { hasAdminAccess, loading } = useAuth();
  if (isLoading || loading || isRoleResolving) return <p role="status">Verificando tu autorización…</p>;
  if (!actorId || !activeCompany || hasAdminAccess || !showBridge(activeCompany, effectiveCompanyRole,
    isReadOnlyClient || isReadOnlySupportMode)) return <p role="alert">{requestError('MCP_ACCESS')}</p>;
  return <McpPanel context={{ company: activeCompany.id, actor: actorId }} name={activeCompany.name}
    rfc={activeCompany.rfc} mcp={mcp} />;
}

export function McpPanel({ context, name, rfc, mcp }: {
  context: Context; name: string; rfc: string; mcp?: string;
}) {
  return <main className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
    <header className="space-y-2">
      <Link to="/integraciones/librecarga" className="text-sm text-blue-800 underline">Volver a LibreCarga</Link>
      <h1 className="text-2xl font-semibold">LibrePaq · {mcp ? 'Revisión de solicitud MCP' : 'Accesos y solicitudes MCP'}</h1>
      <p>{name} · {rfc}</p>
    </header>
    {mcp ? <McpRequest key={JSON.stringify([context, mcp])} context={context} id={mcp} /> :
      <McpAccess key={JSON.stringify(context)} context={context} />}
  </main>;
}

function McpAccess({ context }: { context: Context }) {
  const q = useQuery({ ...settings, queryKey: ['lp-mcp', context], queryFn: () => mcpStatus(context.company) });
  if (q.isError) return <p role="alert">{friendly(q.error)}</p>;
  if (!q.data) return <p role="status">Consultando accesos…</p>;
  return <McpKeys status={q.data} company={context.company} refresh={() => void q.refetch()} />;
}

export function McpKeys({ status, company, refresh }: { status: McpStatus; company: string; refresh: () => void }) {
  const [scope, change] = useState<McpScope>('read');
  const [secret, setSecret] = useState('');
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!secret) return;
    const hide = setTimeout(() => setSecret(''), 60_000);
    return () => clearTimeout(hide);
  }, [secret]);
  const manage = useMutation({
    retry: false, gcTime: 0,
    mutationFn: async (revoke?: string) => {
      setSecret('');
      setVisible(false);
      if (revoke) await mcpRevoke(company, revoke);
      else setSecret((await mcpIssue(company, scope)).secret);
    },
    onSuccess: refresh,
  });
  return <>
    <SectionCard title="Solicitudes vigentes" actions={<Button size="sm" variant="secondary" onClick={refresh}>Actualizar</Button>}>
      {status.requests.length === 0 && <p>Sin solicitudes vigentes para esta empresa.</p>}
      {status.requests.map(row => <div className="flex flex-wrap justify-between gap-2 border-b py-2" key={row.id}>
        <Link to={route} search={{ mcp: row.id }} className="text-blue-800 underline">
          {title[row.intent]} · {row.bankCode} · {row.date}
        </Link>
        <span>{row.decision ? action[row.decision] : 'Pendiente'} · Vence {when(row.expiresAt)}</span>
      </div>)}
    </SectionCard>
    <SectionCard title="Conectar un asistente" bodyClassName="space-y-3">
      <p>La clave permite consultar datos bancarios de esta empresa durante 24 horas. Puedes permitir que el asistente prepare solicitudes. Sólo tú decides en LibrePaq.</p>
      <label className="block">Servidor MCP
        <input readOnly value={librePaqMcpUrl} className="block w-full rounded border p-2 font-mono text-sm" />
      </label>
      <label className="block">Permiso de la nueva clave{' '}
        <select value={scope} onChange={e => change(e.target.value === 'prepare' ? 'prepare' : 'read')}
          className="rounded border p-2">
          <option value="read">Sólo consulta</option><option value="prepare">Consulta y preparación de pólizas</option>
        </select>
      </label>
      <Button disabled={manage.isPending || !!secret || status.keys.length >= 5}
        onClick={() => manage.mutate(undefined)}>Generar clave por 24 horas</Button>
      {secret && <div className="space-y-2 rounded-lg bg-amber-50 p-3">
        <p>Guárdala en el campo seguro de token Bearer de tu cliente MCP. Evita pegarla en el chat. Se ocultará en un minuto.</p>
        <input readOnly aria-label="Clave de acceso temporal" className="w-full rounded border p-2 font-mono text-sm"
          type={visible ? 'text' : 'password'} autoComplete="off" data-sentry-mask value={secret} onFocus={e => e.target.select()} />
        <Button size="sm" variant="secondary" aria-pressed={visible} onClick={() => setVisible(!visible)}>
          {visible ? 'Enmascarar' : 'Mostrar para copiar'}
        </Button>{' '}
        <Button size="sm" variant="secondary" onClick={() => setSecret('')}>Ocultar clave</Button>
      </div>}
      {manage.isError && <p role="alert">{friendly(manage.error)}</p>}
      <h3 className="font-semibold">Claves vigentes ({status.keys.length} de 5)</h3>
      <p>Revocar una clave cancela el acceso a sus solicitudes pendientes.</p>
      {status.keys.map(key => <div key={key.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
        <span>{key.scope === 'read' ? 'Sólo consulta' : 'Consulta y preparación'} · Emitida {when(key.issuedAt)} · Vence {when(key.expiresAt)}</span>
        <Button size="sm" variant="danger-outline" disabled={manage.isPending} onClick={() => manage.mutate(key.id)}>Revocar clave</Button>
      </div>)}
    </SectionCard>
  </>;
}

function McpRequest({ context, id }: { context: Context; id: string }) {
  const q = useQuery({ ...settings, queryKey: ['lp-mcp', context, id], queryFn: () => mcpDetail(context.company, id) });
  return <>
    <div className="flex flex-wrap justify-between gap-2">
      <Link to={route} search={{}} className="text-blue-800 underline">Ver todas las solicitudes</Link>
      <Button size="sm" variant="secondary" disabled={q.isFetching} onClick={() => void q.refetch()}>Actualizar solicitud</Button>
    </div>
    {q.isError ? <p role="alert">{friendly(q.error)}</p> : !q.data || q.isFetching ? <p role="status">Comprobando la versión…</p> :
      <McpReview detail={q.data} context={context} refresh={() => void q.refetch()} />}
  </>;
}

function McpResult({ receipt }: { receipt: McpReceipt }) {
  return <div className="space-y-2" role="status">
    <p>{receipt.group ? 'Enviada a revisión en Reconstrucción' : action[receipt.decision]} · {when(receipt.at)}</p>
    <p className="break-all">Acuse {receipt.id}</p>
    {receipt.group && <Link to="/integraciones/librecarga" className="text-blue-800 underline">
      Abrir Reconstrucción
    </Link>}
    {receipt.journal && <Link to="/polizas" search={{ polizaId: receipt.journal }}
      className="text-blue-800 underline">Abrir póliza</Link>}
  </div>;
}

export function McpReview({ context, detail, refresh }: { context: Context; detail: McpDetail; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [expired, setExpired] = useState(() => Date.parse(detail.expiresAt) <= Date.now());
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(detail.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [detail.expiresAt]);
  const client = useQueryClient();
  const decide = useMutation({
    retry: false, gcTime: 0,
    mutationFn: (value: Decision) => mcpDecide(context.company, detail, value),
    onSuccess: result => {
      if (result.decision === 'approve') {
        invalidateAccountingQueries(client, context.company);
        void client.invalidateQueries({ queryKey: ['erp27-bank'] });
      }
    },
    onError: () => { setConfirmed(false); },
  });
  const resolved = detail.receipt ?? decide.data;
  const possible = detail.snapshot.intent !== 'review' && !detail.changed &&
    (detail.snapshot.intent !== 'rebuild' || !!detail.snapshot.rebuild);
  if (expired && !resolved) return <p role="alert">La solicitud venció. Prepara una nueva desde el asistente.</p>;
  return <SectionCard title={title[detail.snapshot.intent]} bodyClassName="space-y-4">
    {resolved ? <McpResult receipt={resolved}/> : <p>Vence {when(detail.expiresAt)}. La revisión mantiene intactos los saldos.</p>}
    {detail.changed && <h3 className="font-semibold">Propuesta original sin vigencia</h3>}
    <McpPlan plan={detail.snapshot}/>
    <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Ocultar soporte' : 'Ver soporte bancario'}
    </Button>
    {open && <McpEvidence detail={detail} context={context}/>}
    {detail.changed && <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
      <p role="alert">Cambió la información de la propuesta. {detail.error ? requestError(detail.error) : 'Compara los datos actuales y pide una nueva versión.'}</p>
      {detail.current && <><h3 className="font-semibold">Situación actual</h3><McpPlan plan={detail.current}/></>}
    </div>}
    {!resolved && <>
      {possible && <label className="flex items-start gap-2">
        <input type="checkbox" checked={confirmed} disabled={decide.isPending || decide.isError}
          onChange={e => setConfirmed(e.target.checked)} />
        Verifiqué el PDF, las cuentas, los importes y los antecedentes de esta versión.
      </label>}
      <div className="flex flex-wrap gap-3">
        {possible && <Button disabled={!confirmed || decide.isPending || decide.isError} onClick={() => decide.mutate('approve')}>
          {detail.snapshot.intent === 'rebuild' ? 'Confirmar y enviar a revisión' :
            detail.snapshot.intent === 'link' ? 'Confirmar vínculo' : 'Aprobar y registrar póliza'}
        </Button>}
        <Button variant="secondary" disabled={decide.isPending || decide.isError} onClick={() => decide.mutate('return')}>Devolver para corrección</Button>
        <Button variant="danger-outline" disabled={decide.isPending || decide.isError} onClick={() => decide.mutate('reject')}>Rechazar solicitud</Button>
      </div>
      {decide.isError && <p role="alert">{friendly(decide.error)} <button type="button" className="underline" onClick={refresh}>Recuperar acuse</button></p>}
    </>}
  </SectionCard>;
}
