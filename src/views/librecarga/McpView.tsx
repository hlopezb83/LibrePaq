import { useEffect, useState } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { mcpDecide, mcpDetail, mcpStatus, requestError, type Decision, type McpDetail, type McpReceipt } from '../../lib/librecarga/mcp';
import { McpConnections, mcpWhen as when, type McpContext as Context } from './McpConnections';
import { useMcpAccess } from './useMcpAccess';
import { McpEvidence, McpPlan } from './McpPlan';

const title = {
  journal: 'Póliza bancaria', link: 'Vínculo con póliza existente', review: 'Revisión de antecedentes',
  rebuild: 'Distribución en el libro reconstruido',
};
const action = { approve: 'Aprobada', reject: 'Rechazada', return: 'Devuelta para corrección' };
const settings = { retry: false, gcTime: 0, refetchOnWindowFocus: false };
const route = '/propuestas-mcp';
const friendly = (e: unknown) => e instanceof Error && e.name === 'Error' ? e.message : requestError('');

export function McpView() {
  const { mcp } = useSearch({ from: '/integraciones/librecarga/mcp' });
  return <McpProposals mcp={mcp} />;
}

export function McpProposalsView() {
  const { mcp } = useSearch({ from: route });
  return <McpProposals mcp={mcp} />;
}

function McpProposals({ mcp }: { mcp?: string }) {
  const { waiting, identity } = useMcpAccess();
  if (waiting) return <p role="status">Verificando tu autorización…</p>;
  if (!identity) return <p role="alert">{requestError('MCP_ACCESS')}</p>;
  return <McpPanel {...identity} mcp={mcp} />;
}

export function McpSettingsView() {
  const { waiting, identity } = useMcpAccess();
  if (waiting) return <p role="status">Verificando tu autorización…</p>;
  if (!identity) return <p role="alert">{requestError('MCP_ACCESS')}</p>;
  return <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
    <header className="space-y-2">
      <Link to="/integraciones" className="text-sm text-blue-800 underline">Volver a Integraciones</Link>
      <h1 className="text-2xl font-semibold">Asistentes de IA y MCP</h1>
      <p>{identity.name} · {identity.rfc}</p>
    </header>
    <McpConnections key={JSON.stringify(identity.context)} context={identity.context} />
  </div>;
}

export function McpPanel({ context, name, rfc, mcp }: {
  context: Context; name: string; rfc: string; mcp?: string;
}) {
  return <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
    <header className="space-y-2">
      <div className="flex flex-wrap gap-3 text-sm text-blue-800 underline">
        <Link to="/fiscal-bancos" search={{ tab: 'CONCILIACION' }}>Ir a Bancos</Link>
        <Link to="/polizas">Ir a Pólizas</Link>
        <Link to="/integraciones/asistentes-mcp">Administrar conexiones</Link>
      </div>
      <h1 className="text-2xl font-semibold">{mcp ? 'LibrePaq · Revisión de solicitud MCP' : 'Propuestas de IA'}</h1>
      <p>{name} · {rfc}</p>
    </header>
    {mcp ? <McpRequest key={JSON.stringify([context, mcp])} context={context} id={mcp} /> :
      <McpInbox key={JSON.stringify(context)} context={context} />}
  </div>;
}

function McpInbox({ context }: { context: Context }) {
  const q = useQuery({ ...settings, queryKey: ['lp-mcp', context], queryFn: () => mcpStatus(context.company) });
  if (q.isError) return <p role="alert">{friendly(q.error)} <button type="button" className="underline"
    onClick={() => void q.refetch()}>Volver a consultar</button></p>;
  if (!q.data) return <p role="status">Consultando propuestas…</p>;
  return <SectionCard title="Solicitudes vigentes" actions={<Button size="sm" variant="secondary"
    disabled={q.isFetching} onClick={() => void q.refetch()}>Actualizar</Button>}>
    <p>Las propuestas vencen a los 30 minutos o cuando vence su clave.</p>
    {q.data.requests.length === 0 && <p>Sin solicitudes vigentes para esta empresa.</p>}
    {q.data.requests.map(row => <div className="flex flex-wrap justify-between gap-2 border-b py-2" key={row.id}>
      <Link to={route} search={{ mcp: row.id }} className="text-blue-800 underline">
        {title[row.intent]} · {row.bankCode} · {row.date}
      </Link>
      <span>{row.decision ? action[row.decision] : 'Pendiente'} · Vence {when(row.expiresAt)}</span>
    </div>)}
  </SectionCard>;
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
