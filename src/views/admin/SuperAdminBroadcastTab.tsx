import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Megaphone, Send } from 'lucide-react';
import { AlertBanner, Button, FormField, Input, SegmentedControl, Textarea } from '../../components/ui';
import { apiClient } from '../../lib/api-client';
import { useToast } from '../../context/ToastContext';
import { AdminActiveBroadcastCard, BROADCAST_ALERT_TONES, type BroadcastType } from './AdminActiveBroadcastCard';
import { AdminErrorBanner } from './AdminErrorBanner';
import { formatAdminDateTime, toDatetimeLocalValue, toIsoOrNull } from './adminFormatters';

const EXPIRATION_PRESETS = [
  { label: '+2 h', hours: 2 },
  { label: '+24 h', hours: 24 },
  { label: '+7 días', hours: 24 * 7 }
] as const;

const TYPE_OPTIONS: ReadonlyArray<{ id: BroadcastType; label: string }> = [
  { id: 'info', label: 'Informativo' },
  { id: 'warning', label: 'Advertencia' },
  { id: 'success', label: 'Novedad' }
];

export function SuperAdminBroadcastTab({ canManage = true }: { canManage?: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const publishBtnRef = useRef<HTMLButtonElement>(null);

  const { data: currentBroadcast, isLoading, isError, refetch } = useQuery({
    queryKey: ['platform-broadcast'],
    queryFn: () => apiClient.getActiveBroadcast(),
    staleTime: 60_000,
    retry: false
  });

  const [syncedId, setSyncedId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [type, setType] = useState<BroadcastType>('info');
  const [expiresAtInput, setExpiresAtInput] = useState('');
  const [pendingPayload, setPendingPayload] = useState<{
    title: string;
    message: string;
    type: BroadcastType;
    expiresAt: string | null;
  } | null>(null);

  const cancelPending = () => {
    setPendingPayload(null);
    requestAnimationFrame(() => publishBtnRef.current?.focus());
  };

  useEffect(() => {
    const incomingId = currentBroadcast?.active ? currentBroadcast.id : null;
    if (incomingId && incomingId !== syncedId) {
      setTitle(currentBroadcast?.title ?? '');
      setMessage(currentBroadcast?.message ?? '');
      setType(currentBroadcast?.type ?? 'info');
      setExpiresAtInput(toDatetimeLocalValue(currentBroadcast?.expiresAt));
      setPendingPayload(null);
      setSyncedId(incomingId);
    } else if (!incomingId && syncedId !== null) {
      setSyncedId(null);
    }
  }, [currentBroadcast, syncedId]);

  const invalidateBroadcastQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['platform-broadcast'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs-paginated'] })
    ]);
  };

  const publishMutation = useMutation({
    mutationFn: (payload: { title: string; message: string; type: BroadcastType; expiresAt?: string | null }) =>
      apiClient.publishBroadcast(payload),
    onSuccess: async (published) => {
      queryClient.setQueryData(['platform-broadcast'], published);
      setSyncedId(published.id);
      setPendingPayload(null);
      await invalidateBroadcastQueries();
      toast.success('¡Comunicado global publicado en la nube! Visible para todos los despachos.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Error al publicar comunicado.')
  });

  const clearMutation = useMutation({
    mutationFn: () => apiClient.clearBroadcast(),
    onSuccess: async () => {
      queryClient.setQueryData(['platform-broadcast'], null);
      setSyncedId(null);
      setTitle('');
      setMessage('');
      setExpiresAtInput('');
      await invalidateBroadcastQueries();
      toast.info('El comunicado global ha sido retirado de la plataforma.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Error al retirar comunicado.')
  });

  const isPending = publishMutation.isPending || clearMutation.isPending;

  const handleSaveBroadcast = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) {
      toast.warning('Ingresa un título y mensaje para el comunicado.');
      return;
    }
    const expiresAt = toIsoOrNull(expiresAtInput);
    if (expiresAtInput && !expiresAt) {
      toast.warning('La fecha y hora de expiración no tiene un formato válido.');
      return;
    }
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
      toast.warning('La fecha de expiración debe ser posterior al momento actual.');
      return;
    }
    setPendingPayload({ title: title.trim(), message: message.trim(), type, expiresAt });
  };

  return (
    <div className="bg-white border border-slate-300/80 rounded-2xl p-5 shadow-2xs space-y-4">
      <div>
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Megaphone className="w-5 h-5 text-amber-600" aria-hidden="true" />
          Avisos y Comunicados Globales (Cintillo Superior)
        </h2>
        <p className="text-xs text-slate-600 mt-0.5">
          Publica un cintillo destacado en la parte superior de LibrePaq Pro para todos los usuarios conectados en la nube
        </p>
      </div>

      {isError && (
        <AdminErrorBanner
          message="No se pudo consultar el comunicado activo en la nube."
          onRetry={() => void refetch()}
        />
      )}

      {isLoading && !currentBroadcast && (
        <p role="status" className="text-xs text-slate-600 py-2">Consultando comunicado activo en la plataforma...</p>
      )}

      {currentBroadcast?.active && (
        <AdminActiveBroadcastCard
          broadcast={currentBroadcast}
          canManage={canManage}
          isPending={isPending}
          isClearing={clearMutation.isPending}
          onClear={() => clearMutation.mutate()}
        />
      )}

      {canManage ? (
        <form onSubmit={handleSaveBroadcast} className="space-y-3.5 pt-2 border-t border-slate-200">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div className="md:col-span-2">
              <FormField
                htmlFor="broadcast-title"
                label={
                  <span className="inline-flex items-center justify-between w-full gap-2">
                    <span>Título del Comunicado</span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-600">{title.length}/200</span>
                  </span>
                }
              >
                <Input
                  id="broadcast-title"
                  name="broadcastTitle"
                  type="text"
                  maxLength={200}
                  required
                  disabled={isPending}
                  value={title}
                  onChange={(e) => { setTitle(e.target.value); if (pendingPayload) setPendingPayload(null); }}
                  placeholder="ej. Mantenimiento programado de servidores SAT o Nueva función disponible"
                />
              </FormField>
            </div>
            <div>
              <FormField htmlFor="broadcast-expires-at" label="Expiración automática (opcional)">
                <Input
                  id="broadcast-expires-at"
                  name="broadcastExpiresAt"
                  type="datetime-local"
                  min={toDatetimeLocalValue(new Date().toISOString())}
                  disabled={isPending}
                  value={expiresAtInput}
                  onChange={(e) => { setExpiresAtInput(e.target.value); if (pendingPayload) setPendingPayload(null); }}
                />
              </FormField>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                {EXPIRATION_PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    variant="secondary"
                    size="sm"
                    disabled={isPending}
                    onClick={() => {
                      setExpiresAtInput(toDatetimeLocalValue(new Date(Date.now() + preset.hours * 3_600_000).toISOString()));
                      if (pendingPayload) setPendingPayload(null);
                    }}
                    className="rounded-full py-0.5 text-[11px]"
                  >
                    {preset.label}
                  </Button>
                ))}
                {expiresAtInput && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isPending}
                    onClick={() => { setExpiresAtInput(''); if (pendingPayload) setPendingPayload(null); }}
                    className="rounded-full py-0.5 text-[11px] border-slate-300"
                  >
                    Sin expiración
                  </Button>
                )}
              </div>
            </div>
          </div>

          <FormField
            htmlFor="broadcast-message"
            label={
              <span className="inline-flex items-center justify-between w-full gap-2">
                <span>Mensaje Completo</span>
                <span className="text-[11px] font-mono tabular-nums text-slate-600">{message.length}/1000</span>
              </span>
            }
          >
            <Textarea
              id="broadcast-message"
              name="broadcastMessage"
              maxLength={1000}
              required
              disabled={isPending}
              value={message}
              onChange={(e) => { setMessage(e.target.value); if (pendingPayload) setPendingPayload(null); }}
              rows={3}
              placeholder="Escribe el mensaje claro que verán todos los contadores..."
              className="resize-y"
            />
          </FormField>

          {(title.trim() || message.trim()) && (
            <div role="region" aria-label="Vista previa del comunicado">
              <AlertBanner
                tone={BROADCAST_ALERT_TONES[type]}
                liveMode="none"
                title={
                  <>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-700">
                      Vista previa en vivo
                    </span>
                    <span className="font-bold break-words">{title.trim() || 'Título del comunicado'}</span>
                  </>
                }
              >
                {message.trim() && <p className="text-[11px] text-slate-800 break-words mt-0.5">{message.trim()}</p>}
                {expiresAtInput && (
                  <p className="text-[11px] text-slate-700 mt-0.5">
                    Vigente hasta: {formatAdminDateTime(toIsoOrNull(expiresAtInput) || expiresAtInput)}
                  </p>
                )}
              </AlertBanner>
            </div>
          )}

          {pendingPayload && (
            <AlertBanner
              tone="warning"
              icon={<AlertTriangle className="w-4 h-4" aria-hidden="true" />}
              title="¿Publicar este comunicado global para todos los usuarios activos?"
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" size="sm" autoFocus disabled={publishMutation.isPending} onClick={cancelPending}>
                    Cancelar
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={publishMutation.isPending}
                    loading={publishMutation.isPending}
                    onClick={() => publishMutation.mutate(pendingPayload)}
                  >
                    {publishMutation.isPending ? 'Publicando...' : 'Confirmar y Publicar'}
                  </Button>
                </div>
              }
            >
              El cintillo aparecerá de inmediato en la parte superior de todas las sesiones del despacho.
            </AlertBanner>
          )}

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
            <div>
              <span id="broadcast-type-label" className="block text-xs font-bold text-slate-700 mb-1">Tipo de Alerta</span>
              <SegmentedControl
                size="sm"
                ariaLabel="Tipo de Alerta"
                options={TYPE_OPTIONS}
                value={type}
                onChange={(nextType) => {
                  if (!isPending) {
                    setType(nextType);
                    if (pendingPayload) setPendingPayload(null);
                  }
                }}
              />
            </div>

            <Button
              ref={publishBtnRef}
              type="submit"
              variant="primary"
              size="md"
              loading={publishMutation.isPending}
              disabled={isPending || !title.trim() || !message.trim()}
              title={!title.trim() || !message.trim() ? 'Ingresa título y mensaje para publicar' : undefined}
              leftIcon={<Send className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {publishMutation.isPending ? 'Publicando...' : currentBroadcast?.active ? 'Actualizar Comunicado' : 'Publicar Comunicado en Vivo'}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-xs text-slate-600 pt-2 border-t border-slate-200">
          Solo el Dueño de Plataforma puede publicar o retirar comunicados globales.
        </p>
      )}
    </div>
  );
}
