import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, getButtonClasses, LoadingState, ModalShell, SectionCard, StatusBadge, type BadgeTone } from '../../components/ui';
import {
  librePaqMcpUrl, mcpCloseConnection, mcpConnect, mcpConnections, mcpRenew,
  type McpConnection, type McpScope,
} from '../../lib/librecarga/mcp';

export type McpContext = { company: string; actor: string };
export const mcpWhen = (value: string) => new Date(value).toLocaleString('es-MX');
const hour = 60 * 60 * 1_000;

type Change = { action: 'issue' } | { action: 'renew' | 'finish' | 'revoke'; key: string };
function statusOf(connection: McpConnection, now: number): { tone: BadgeTone; text: string } {
  if (connection.revokedAt) return { tone: 'slate', text: 'Revocada' };
  const remaining = Date.parse(connection.expiresAt) - now;
  if (remaining <= 0) return { tone: 'red', text: 'Vencida' };
  if (remaining <= 24 * hour) return {
    tone: 'orange',
    text: connection.lastUsedAt ? 'Vence en menos de 24 horas' : 'Pendiente de conexión · Vence en menos de 24 horas',
  };
  return connection.lastUsedAt ? { tone: 'emerald', text: 'Conectada' } : { tone: 'slate', text: 'Pendiente de conexión' };
}

export function McpConnections({ context }: { context: McpContext }) {
  const q = useQuery({
    queryKey: ['lp-mcp-connections', context], queryFn: () => mcpConnections(context.company),
    retry: false, gcTime: 0, refetchInterval: 30_000,
  });
  if (q.isError && !q.data) return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">No se pudieron consultar las conexiones.{' '}
    <button type="button" className={getButtonClasses('ghost', 'sm')} onClick={() => void q.refetch()}>Volver a consultar</button></p>;
  if (!q.data) return <LoadingState title="Consultando accesos…" />;
  return <>
    {q.isError && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">No se pudo actualizar la lista. La última consulta sigue visible.</p>}
    <McpKeys connections={q.data} company={context.company} refresh={() => void q.refetch()} />
  </>;
}

function McpKeys({ connections, company, refresh }: { connections: McpConnection[]; company: string; refresh: () => void }) {
  const [scope, setScope] = useState<McpScope>('read');
  const [name, setName] = useState('Codex');
  const [issued, setIssued] = useState<{ secret: string; expiresAt: string } | null>(null);
  const [confirm, setConfirm] = useState<{ action: 'finish' | 'revoke'; key: string; previous: McpConnection } | null>(null);
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmTitle = useId();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!issued) return;
    const hide = setTimeout(() => setIssued(null), 60_000);
    return () => clearTimeout(hide);
  }, [issued]);
  const manage = useMutation({
    retry: false, gcTime: 0,
    mutationFn: async (change: Change) => {
      setIssued(null);
      setNotice('');
      if (change.action === 'issue') {
        setIssued(await mcpConnect(company, scope, name));
      } else if (change.action === 'renew') {
        setIssued(await mcpRenew(company, change.key));
      } else {
        await mcpCloseConnection(company, change.key, change.action);
        setNotice(change.action === 'finish' ? 'Renovación completada.' : 'Clave revocada.');
        setConfirm(null);
      }
    },
    onSettled: refresh,
  });
  const active = connections.filter(key => !key.revokedAt && Date.parse(key.expiresAt) > now);
  const history = connections.filter(key => !active.includes(key));
  const busy = manage.isPending || !!issued || !!confirm;
  const full = active.length >= 5;

  async function copy(value: string, kind: 'server' | 'secret') {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(kind === 'secret' ? 'Clave copiada.' : 'Dirección copiada.');
    } catch {
      setNotice('No se pudo copiar. Verifica el permiso del portapapeles y vuelve a intentar.');
    }
  }

  return <>
    <SectionCard title="Conectar asistente" bodyClassName="space-y-3 text-xs text-slate-700">
      <p className="text-slate-600">Genera una clave de esta empresa por 7 días. Las propuestas se deciden en LibrePaq.</p>
      <label className="block font-medium text-slate-700">Nombre del asistente
        <input maxLength={60} value={name} onChange={e => setName(e.target.value)} className="mt-1 block w-full max-w-md rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" />
      </label>
      <label className="block font-medium text-slate-700">Permiso de la nueva clave
        <select value={scope} onChange={e => setScope(e.target.value === 'prepare' ? 'prepare' : 'read')}
          className="erp-select-standalone mt-1 block w-full max-w-md rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900">
          <option value="read">Solo consulta</option><option value="prepare">Consulta y preparación de pólizas</option>
        </select>
      </label>
      <Button disabled={busy || full || !name.trim()} onClick={() => manage.mutate({ action: 'issue' })}>
        Generar clave por 7 días
      </Button>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 font-medium text-slate-700">Servidor MCP
          <input readOnly value={librePaqMcpUrl} className="mt-1 block w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900" />
        </label>
        <Button variant="secondary" size="sm" onClick={() => void copy(librePaqMcpUrl, 'server')}>Copiar dirección</Button>
      </div>
      <details open className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
        <summary className="cursor-pointer font-semibold text-slate-700">Detalles técnicos de conexión</summary>
        <p className="mt-2 text-slate-600">Usa el transporte HTTP, la dirección de arriba y la clave en una variable de entorno privada (Configurar Codex).</p>
        <code className="mt-1.5 block break-all rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px] text-slate-700">codex mcp add librepaq --url {librePaqMcpUrl} --bearer-token-env-var LIBREPAQ_MCP_TOKEN</code>
      </details>
      {issued && <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
        <p>Vence {mcpWhen(issued.expiresAt)}. Copia la clave sin mostrarla. Podrás copiarla durante un minuto.</p>
        <p>Guárdala en el campo seguro de tu cliente MCP y evita pegarla en conversaciones.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void copy(issued.secret, 'secret')}>Copiar clave</Button>
          <Button size="sm" variant="secondary" onClick={() => setIssued(null)}>Ya guardé la clave</Button>
        </div>
      </div>}
      {notice && <p role="status" className="text-xs text-slate-700">{notice}</p>}
      {manage.isError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">{manage.error.message}</p>}
    </SectionCard>
    <SectionCard title={`Conexiones activas (${active.length} de 5)`}
      actions={<Button size="sm" variant="secondary" onClick={refresh}>Actualizar</Button>} bodyClassName="space-y-3 text-xs text-slate-700">
      {!active.length && <p className="text-slate-600">Sin conexiones activas para esta empresa.</p>}
      {full && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950">Ya tienes cinco accesos. Revoca uno antes de generar una clave o renovar otra.</p>}
      {active.map(key => {
        const previous = active.find(item => item.id === key.replacesId);
        const replacement = active.find(item => item.replacesId === key.id);
        return <div key={key.id} className="space-y-2 border-b border-slate-200 py-3">
          <ConnectionSummary connection={key} now={now} />
          {replacement && <p className="text-slate-600">Hay una clave de reemplazo. Completa la renovación desde esa conexión.</p>}
          {previous && !key.lastUsedAt && <p className="text-slate-600">Actualiza la clave en tu asistente y comprueba la conexión.</p>}
          <div className="flex flex-wrap gap-2">
            {key.method === 'oauth' && <p className="text-slate-600">Renueva la autorización OAuth mediante el cliente que la configuró.</p>}
            {key.method === 'bearer' && !previous && !replacement && <Button size="sm" variant="secondary" disabled={busy || full}
              onClick={() => manage.mutate({ action: 'renew', key: key.id })}>Renovar acceso</Button>}
            {previous && <Button size="sm" variant="secondary" disabled={busy || !key.lastUsedAt}
              onClick={() => setConfirm({ action: 'finish', key: key.id, previous })}>Completar renovación</Button>}
            <Button size="sm" variant="danger-outline" disabled={busy}
              onClick={() => setConfirm({ action: 'revoke', key: key.id, previous: key })}>Revocar clave</Button>
          </div>
        </div>;
      })}
    </SectionCard>
    <ModalShell dialogRef={dialog} isOpen={!!confirm} busy={manage.isPending}
      onClose={() => { setConfirm(null); manage.reset(); }}
      title="Confirmar revocación" titleId={confirmTitle} role="alertdialog" maxWidth="sm"
      footer={<>
        <Button size="sm" variant="secondary" disabled={manage.isPending}
          onClick={() => { setConfirm(null); manage.reset(); }}>Cancelar</Button>
        <Button size="sm" variant="danger-outline" disabled={manage.isPending || !confirm}
          onClick={() => { if (confirm) manage.mutate({ action: confirm.action, key: confirm.key }); }}>Confirmar revocación</Button>
      </>}>
      {confirm && <p className="text-xs text-slate-700">Se revocará la clave de {confirm.previous.name} de la empresa activa.
        Solicitudes pendientes detectadas con esa clave ({confirm.previous.pendingCount}).
        Al revocarla, se cierran sus solicitudes pendientes y se conservan las pólizas registradas.</p>}
      {manage.isError && confirm && <p role="alert" className="text-xs text-red-800">{manage.error.message}</p>}
    </ModalShell>
    <SectionCard title="Historial de conexiones" bodyClassName="text-xs text-slate-700">
      {!history.length && <p className="text-slate-600">Sin conexiones vencidas o revocadas.</p>}
      {history.map(key => <div key={key.id} className="border-b border-slate-200 py-3"><ConnectionSummary connection={key} now={now} /></div>)}
    </SectionCard>
  </>;
}

function ConnectionSummary({ connection, now }: { connection: McpConnection; now: number }) {
  const status = statusOf(connection, now);
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <strong className="min-w-0 break-words">{connection.name}</strong>
      <StatusBadge tone={status.tone} dot className="max-w-full whitespace-normal">{status.text}</StatusBadge>
    </div>
    <p className="text-slate-700">{connection.scope === 'read' ? 'Solo consulta' : 'Consulta y preparación'}</p>
    <p className="text-[11px] text-slate-600 tabular-nums">Emitida {mcpWhen(connection.issuedAt)} · Vence {mcpWhen(connection.expiresAt)}</p>
    {connection.lastUsedAt && <p className="text-[11px] text-slate-600 tabular-nums">Último uso {mcpWhen(connection.lastUsedAt)}</p>}
    {connection.revokedAt && <p className="text-[11px] text-slate-600 tabular-nums">Revocada {mcpWhen(connection.revokedAt)}</p>}
  </>;
}

