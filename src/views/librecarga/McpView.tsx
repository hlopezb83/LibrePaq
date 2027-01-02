import { useEffect, useState } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plug } from 'lucide-react';
import { Button, getButtonClasses, LoadingState, PageHeader, SectionCard } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { mcpDecide, mcpDetail, mcpStatus, requestError, type Decision, type McpDetail, type McpReceipt } from '../../lib/librecarga/mcp';
import { McpConnections, mcpWhen as when, type McpContext as Context } from './McpConnections';
import { useMcpAccess } from './useMcpAccess';
import { McpEvidence, McpPlan } from './McpPlan';
import { matchingSatGroup } from './McpOperations';
import { McpIncorporacionLote } from './McpIncorporacionLote';
import { c0, c1, c123, c15, c258, c3, c5 } from '../../components/ui/cls';

const title = {
  account: 'Alta de auxiliar en MXN', manual: 'Póliza manual en MXN', incorporate: 'Incorporación del estado completo',
  journal: 'Póliza bancaria', link: 'Vínculo con póliza existente', review: 'Revisión de antecedentes',
  reclass: 'Reclasificar una póliza existente',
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
  if (waiting) return <LoadingState title="Verificando tu autorización…" />;
  if (!identity) return <p role="alert" className={c5}>{requestError('MCP_ACCESS')}</p>;
  return <McpPanel {...identity} mcp={mcp} />;
}

export function McpSettingsView() {
  const { waiting, identity } = useMcpAccess();
  if (waiting) return <LoadingState title="Verificando tu autorización…" />;
  if (!identity) return <p role="alert" className={c5}>{requestError('MCP_ACCESS')}</p>;
  return <div className="space-y-4">
    <PageHeader icon={<Plug className="w-5 h-5" aria-hidden="true" />} title="Asistentes de IA y MCP"
      subtitle={<>{identity.name} · <span className="font-mono">{identity.rfc}</span></>}
      actions={<Link to="/integraciones" className={getButtonClasses('secondary', 'sm')}>Volver a Integraciones</Link>} />
    <McpConnections key={JSON.stringify(identity.context)} context={identity.context} />
  </div>;
}

export function McpPanel({ context, name, rfc, mcp }: {
  context: Context; name: string; rfc: string; mcp?: string;
}) {
  return <div className="space-y-4">
    <PageHeader icon={<Plug className="w-5 h-5" aria-hidden="true" />}
      title={mcp ? 'LibrePaq · Revisión de solicitud MCP' : 'Propuestas de IA'}
      subtitle={<>{name} · <span className="font-mono">{rfc}</span></>}
      actions={<>
        <Link to="/fiscal-bancos" search={{ tab: 'CONCILIACION' }} className={getButtonClasses('secondary', 'sm')}>Ir a Bancos</Link>
        <Link to="/polizas" className={getButtonClasses('secondary', 'sm')}>Ir a Pólizas</Link>
        <Link to="/integraciones/asistentes-mcp" className={getButtonClasses('secondary', 'sm')}>Administrar conexiones</Link>
      </>} />
    {mcp ? <McpRequest key={JSON.stringify([context, mcp])} context={context} id={mcp} /> :
      <McpInbox key={JSON.stringify(context)} context={context} />}
  </div>;
}

function McpInbox({ context }: { context: Context }) {
  const q = useQuery({ ...settings, queryKey: ['lp-mcp', context], queryFn: () => mcpStatus(context.company) });
  const unavailable = q.isError && <p role="alert" className={c5}>{friendly(q.error)}{' '}
    <button type="button" className={getButtonClasses('ghost', 'sm')} onClick={() => void q.refetch()}>Volver a consultar</button></p>;
  if (!q.data) return unavailable || <LoadingState title="Consultando propuestas…" />;
  return <>
    {unavailable}
    <McpIncorporacionLote context={context} requests={q.data.requests} unavailable={q.isError} />
    <SectionCard title="Solicitudes vigentes" actions={<Button size="sm" variant="secondary"
      disabled={q.isFetching} onClick={() => void q.refetch()}>Actualizar</Button>}>
      <p className="text-xs text-slate-600 mb-2">Las propuestas vencen a los 30 minutos o cuando vence su clave.</p>
      {q.data.requests.length === 0 && <p className={c1}>Sin solicitudes vigentes para esta empresa.</p>}
      {q.data.requests.map(row => <div className="flex flex-wrap justify-between gap-2 border-b border-slate-200 py-2 text-xs" key={row.id}>
        <Link to={route} search={{ mcp: row.id }} className="font-medium text-blue-800 underline">
          {title[row.intent]} · <span className="font-mono">{row.bankCode}</span> · <span className={c0}>{row.date}</span>
        </Link>
        <span className="text-slate-600 tabular-nums">{row.decision ? action[row.decision] : 'Pendiente'} · Vence {when(row.expiresAt)}</span>
      </div>)}
    </SectionCard>
  </>;
}

function McpRequest({ context, id }: { context: Context; id: string }) {
  const q = useQuery({ ...settings, queryKey: ['lp-mcp', context, id], queryFn: () => mcpDetail(context.company, id) });
  return <>
    <div className="flex flex-wrap justify-between gap-2">
      <Link to={route} search={{}} className={getButtonClasses('secondary', 'sm')}>Ver todas las solicitudes</Link>
      <Button size="sm" variant="secondary" disabled={q.isFetching} onClick={() => void q.refetch()}>Actualizar solicitud</Button>
    </div>
    {q.isError ? <p role="alert" className={c5}>{friendly(q.error)}</p> :
      !q.data || q.isFetching ? <LoadingState title="Comprobando la versión…" /> :
      <McpReview detail={q.data} context={context} refresh={() => void q.refetch()} />}
  </>;
}

function McpResult({ receipt }: { receipt: McpReceipt }) {
  return <div className="space-y-2 text-xs text-slate-700" role="status">
    <p className="font-medium">{receipt.group ? 'Enviada a revisión en Reconstrucción' : action[receipt.decision]} · {when(receipt.at)}</p>
    <p className="break-all font-mono text-[11px] text-slate-600">Acuse {receipt.id}</p>
    {receipt.decision === 'approve' && receipt.intent === 'account' && <p>Auxiliar {receipt.accountCode} creado con saldo inicial cero.</p>}
    {receipt.decision === 'approve' && receipt.intent === 'manual' && <p>Póliza manual registrada con folio {receipt.folio}. La conciliación se revisa por separado.</p>}
    {receipt.decision === 'approve' && receipt.intent === 'incorporate' && <p>Se incorporaron {receipt.count} movimientos al auxiliar {receipt.accountCode} sin generar pólizas ni cruces.</p>}
    {receipt.group && <Link to="/integraciones/librecarga" className={getButtonClasses('secondary', 'sm')}>
      Abrir Reconstrucción
    </Link>}
    {receipt.journal && <Link to="/polizas" search={{ polizaId: receipt.journal }}
      className={getButtonClasses('secondary', 'sm')}>Abrir póliza</Link>}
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
        if (result.intent === 'incorporate') {
          void client.invalidateQueries({ queryKey: ['erp27-statements'] });
          void client.invalidateQueries({ queryKey: ['erp27-inbox'] });
        }
      }
    },
    onError: () => { setConfirmed(false); },
  });
  const resolved = detail.receipt ?? decide.data;
  const possible = detail.snapshot.intent !== 'review' && !detail.changed &&
    (detail.snapshot.intent !== 'account' || !!matchingSatGroup(detail.snapshot)) &&
    (detail.snapshot.intent !== 'rebuild' || !!detail.snapshot.rebuild);
  if (expired && !resolved) return <p role="alert" className={c3}>La solicitud venció. Prepara una nueva desde el asistente.</p>;
  return <SectionCard title={title[detail.snapshot.intent]} bodyClassName="space-y-4">
    {resolved ? <McpResult receipt={resolved}/> : <p className={c1}>Vence {when(detail.expiresAt)}. La revisión mantiene intactos los saldos.</p>}
    {detail.changed && <h3 className={c15}>Propuesta original sin vigencia</h3>}
    <McpPlan plan={detail.snapshot}/>
    {'bankId' in detail.snapshot && <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Ocultar soporte' : 'Ver soporte bancario'}
    </Button>}
    {open && 'bankId' in detail.snapshot && <McpEvidence detail={{snapshot:detail.snapshot}} context={context}/>}
    {detail.changed && <div className={c123}>
      <p role="alert">Cambió la información de la propuesta. {detail.error ? requestError(detail.error) : 'Compara los datos actuales y pide una nueva versión.'}</p>
      {detail.current && <><h3 className="text-sm font-bold text-amber-950">Situación actual</h3><McpPlan plan={detail.current}/></>}
    </div>}
    {!resolved && <>
      {possible && <label className={c258}>
        <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" checked={confirmed} disabled={decide.isPending || decide.isError}
          onChange={e => setConfirmed(e.target.checked)} />
        {detail.snapshot.intent === 'account' ? 'Revisé el código, la agrupadora, la naturaleza y la clave del SAT.' :
          detail.snapshot.intent === 'manual' ? 'Verifiqué los antecedentes, la fecha, las cuentas y los importes de todas las partidas.' :
          detail.snapshot.intent === 'incorporate' ? 'Verifiqué el PDF, el auxiliar y la versión. Confirmo la incorporación de todo el estado.' :
          detail.snapshot.intent === 'reclass' ? 'Verifiqué el CFDI, la póliza y cada cambio de auxiliar de esta versión.' :
          'Verifiqué el PDF, las cuentas, los importes y los antecedentes de esta versión.'}
      </label>}
      <div className="flex flex-wrap gap-3">
        {possible && <Button disabled={!confirmed || decide.isPending || decide.isError} onClick={() => decide.mutate('approve')}>
          {detail.snapshot.intent === 'account' ? 'Aprobar y crear auxiliar' : detail.snapshot.intent === 'incorporate' ? 'Confirmar incorporación completa' :
            detail.snapshot.intent === 'reclass' ? 'Aprobar y reclasificar' : detail.snapshot.intent === 'rebuild' ? 'Confirmar y enviar a revisión' :
            detail.snapshot.intent === 'link' ? 'Confirmar vínculo' : 'Aprobar y registrar póliza'}
        </Button>}
        <Button variant="secondary" disabled={decide.isPending || decide.isError} onClick={() => decide.mutate('return')}>Devolver para corrección</Button>
        <Button variant="danger-outline" disabled={decide.isPending || decide.isError} onClick={() => decide.mutate('reject')}>Rechazar solicitud</Button>
      </div>
      {decide.isError && <p role="alert" className={c5}>{friendly(decide.error)}{' '}
        <button type="button" className={getButtonClasses('ghost', 'sm')} onClick={refresh}>Recuperar acuse</button></p>}
    </>}
  </SectionCard>;
}
