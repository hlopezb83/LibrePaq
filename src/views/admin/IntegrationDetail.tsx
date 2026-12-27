import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Plug } from 'lucide-react';
import { AlertBanner, Button, FormField, ModalShell, StatusBadge, Textarea, type BadgeTone } from '../../components/ui';
import {
  applyIntegrationAction, controlAllowed, getIntegrationPanel, states,
  type AdminAction, type AdminLink, type AdminDetail
} from '../../lib/librecarga/admin';
import { formatAdminDateTime } from './adminFormatters';

const tones: Record<AdminLink['state'], BadgeTone> = {
  active: 'emerald', error: 'red', paused: 'amber', suspended: 'orange', revoked: 'slate', disabled: 'slate', waiting: 'blue'
};
const alerts: Record<string, string> = {
  no_contact: 'Más de 15 minutos sin comunicación',
  delivery_failed: 'Fallos de entrega en LibreCarga',
  rfc_changed: 'El RFC cambió desde la vinculación'
};
const labels: Record<string, string> = {
  suspend: 'Recepción suspendida', resume: 'Recepción reanudada', diagnose: 'Diagnóstico',
  enabled: 'Módulo activado', disabled: 'Módulo desactivado', connected: 'Empresa vinculada', revoked: 'Vínculo revocado'
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const formatActor = (actor: string | null) =>
  !actor ? { label: 'Sistema', detail: null } : UUID_RE.test(actor) ? { label: 'Administrador de plataforma', detail: actor } : { label: actor, detail: null };

export function LinkState({ row }: { row: AdminLink }) {
  const silence = row.state === 'error' && row.alerts.includes('no_contact');
  return (
    <div className="flex flex-wrap items-center gap-1">
      <StatusBadge tone={tones[row.state]}>{silence ? 'Sin comunicación' : states[row.state]}</StatusBadge>
      {row.alerts.length > 0 && <span className="text-xs font-medium text-red-700">
        {row.alerts.length} {row.alerts.length === 1 ? 'alerta' : 'alertas'}
      </span>}
    </div>
  );
}

type Intent = { revision: string; action: 'suspend' | 'resume'; id: string };

export function IntegrationDetail({ actor, company, close }: { actor: string; company: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const [intent, setIntent] = useState<Intent>();
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState('');
  const query = useQuery({
    queryKey: ['admin-integrations', actor, 'detail', company],
    queryFn: () => getIntegrationPanel('', 'all', 1, company),
    retry: false, gcTime: 0, refetchInterval: 60_000
  });
  const row = query.isError ? null : query.data?.detail;
  const operation = useMutation({
    mutationFn: applyIntegrationAction,
    onMutate: () => setFeedback(''),
    onSuccess: result => {
      setIntent(undefined);
      setReason('');
      setFeedback(result.action === 'diagnose'
        ? 'Diagnóstico según el último contacto. ' + (result.alerts.map(code => alerts[code] ?? 'Alerta técnica').join(' · ') || 'Sin alertas abiertas.')
        : labels[result.action] + '.');
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['admin-integrations', actor] }),
        client.invalidateQueries({ queryKey: ['admin-audit-logs-paginated'] })
      ]);
    }
  });
  const busy = operation.isPending;
  const unavailable = !row || !controlAllowed(row);
  const stale = !!intent && intent.revision !== row?.revision;
  function act(action: AdminAction['p_action']) {
    if (unavailable || !row?.revision || busy || stale) return;
    operation.mutate({
      p_company: company, p_action: action, p_reason: action === 'diagnose' ? '' : reason.trim(),
      p_revision: intent?.revision ?? row.revision, p_request: intent?.id ?? crypto.randomUUID()
    });
  }
  function reset() {
    operation.reset();
    setIntent(undefined);
    setReason('');
    setFeedback('');
  }
  return (
    <ModalShell dialogRef={ref} isOpen onClose={() => { if (!busy) { if (intent) reset(); else close(); } }}
      usePortal deferClose busy={busy} maxWidth="2xl" titleId="integration-detail-title"
      title={row?.name ?? 'Expediente de integración'} subtitle={row?.rfc}
      closeLabel="Cerrar expediente de integración" icon={<Plug className="size-4" />} bodyClassName="space-y-4">
      {query.isPending ? <p role="status">Consultando expediente…</p> : query.error ? (
        <AlertBanner tone="danger" action={<Button size="sm" onClick={() => void query.refetch()}>Reintentar</Button>}>
          {query.error.message}
        </AlertBanner>
      ) : !row ? <p>Esta empresa no ha activado la integración con LibreCarga.</p> : (
        <>
          <LinkState row={row} />
          {row.alerts.map(code => <AlertBanner key={code} tone="warning">{alerts[code] ?? 'Alerta técnica'}</AlertBanner>)}
          {!unavailable && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm space-y-3">
              <dl className="grid gap-3 sm:grid-cols-2">
                <div><dt className="text-xs text-slate-600">Envíos de LibreCarga</dt>
                  <dd className="font-semibold">{[row.paused && 'Pausa del cliente', row.remoteSuspended && 'Suspensión técnica'].filter(Boolean).join(' · ') || (row.lastContactAt ? 'Habilitados' : 'Por confirmar')}</dd></div>
                <div><dt className="text-xs text-slate-600">Recepción de LibrePaq</dt>
                  <dd className="font-semibold">{row.localSuspended ? 'Suspendida' : 'Habilitada'}</dd></div>
              </dl>
              <p className="text-xs text-slate-600">El contador puede revisar las propuestas recibidas aun con la recepción suspendida.</p>
              {intent ? (
                <form className="space-y-3" onSubmit={e => {
                  e.preventDefault();
                  if (reason.trim().length >= 8) act(intent.action);
                }}>
                  <p className="font-medium">{intent.action === 'resume'
                    ? '¿Reanudar la recepción? Se respetarán las pausas y suspensiones de LibreCarga.'
                    : '¿Suspender la recepción? Los movimientos nuevos quedarán en la cola de LibreCarga.'}</p>
                  <FormField label="Motivo" htmlFor="integration-reason" required hint="De 8 a 240 caracteres. Evita datos personales o financieros." hintId="integration-reason-help">
                    <Textarea id="integration-reason" autoFocus required value={reason} rows={2} maxLength={240} minLength={8} disabled={busy || stale}
                      onChange={e => setReason(e.target.value.replace(/[\r\n\t]+/g, ' '))} aria-describedby="integration-reason-help" />
                  </FormField>
                  {stale && <AlertBanner tone="warning">La conexión cambió. Cancela y revisa el estado actualizado.</AlertBanner>}
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={reset}>Cancelar</Button>
                    <Button type="submit" variant={intent.action === 'resume' ? 'primary' : 'danger'} size="sm"
                      disabled={stale || reason.trim().length < 8 || busy} loading={busy}>
                      {intent.action === 'resume' ? 'Confirmar reanudación' : 'Confirmar suspensión'}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" leftIcon={<Activity className="size-4" />} disabled={busy}
                    onClick={() => act('diagnose')}>Diagnóstico</Button>
                  <Button size="sm" variant={row.localSuspended ? 'primary' : 'danger-outline'} disabled={busy}
                    onClick={() => {
                      reset();
                      setIntent({ action: row.localSuspended ? 'resume' : 'suspend', revision: row.revision!, id: crypto.randomUUID() });
                    }}>
                    {row.localSuspended ? 'Reanudar recepción' : 'Suspender recepción'}
                  </Button>
                </div>
              )}
            </div>
          )}
          {operation.error && <AlertBanner tone="danger">{operation.error.message}</AlertBanner>}
          {feedback && <p role="status" className="text-sm text-blue-800">{feedback}</p>}
          <History row={row} />
        </>
      )}
    </ModalShell>
  );
}

function History({ row }: { row: AdminDetail }) {
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-2 gap-3">
        {[
          ['Último contacto', formatAdminDateTime(row.lastContactAt)],
          ['Última sincronización exitosa', formatAdminDateTime(row.lastSuccessAt)],
          ['Fecha de corte', row.cutoff], ['En cola de origen', controlAllowed(row) && row.lastContactAt ? row.queued : null],
          ['Entregas fallidas', controlAllowed(row) && row.lastContactAt ? row.failed : null], ['Por revisar', row.pending],
          ['Bloqueadas', row.blocked], ['Rechazadas', row.rejected]
        ].map(([label, value]) => (
          <div key={label}><dt className="text-xs text-slate-600">{label}</dt><dd className="font-medium tabular-nums">{value ?? '—'}</dd></div>
        ))}
      </dl>
      <h3 className="border-t border-slate-200 pt-3 font-semibold">Historial de alertas</h3>
      {!row.incidents.length && <p className="text-slate-600">Sin alertas registradas.</p>}
      {row.incidents.map(e => (
        <div key={e.code + e.openedAt}>
          <p>{alerts[e.code] ?? 'Alerta técnica'}</p>
          <p className="text-xs text-slate-600">Desde {formatAdminDateTime(e.openedAt)} · {e.resolvedAt ? 'Resuelta el ' + formatAdminDateTime(e.resolvedAt) : 'Abierta'}</p>
        </div>
      ))}
      <h3 className="border-t border-slate-200 pt-3 font-semibold">Bitácora de integración</h3>
      {!row.history.length && <p className="text-slate-600">Sin intervenciones registradas.</p>}
      {row.history.map((entry, index) => {
        const actorInfo = formatActor(entry.actor);
        return (
          <div key={entry.at + index} className="break-words">
            <p>{labels[entry.action] ?? 'Cambio del vínculo'} · {formatAdminDateTime(entry.at)}</p>
            <p className="text-xs text-slate-600">
              {actorInfo.label}
              {actorInfo.detail && <span className="font-mono text-[11px] text-slate-500 ml-1.5">({actorInfo.detail.slice(0, 8)}…)</span>}
            </p>
            {entry.reason && <p>{entry.reason}</p>}
          </div>
        );
      })}
    </div>
  );
}
