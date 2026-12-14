import { Megaphone, Send } from 'lucide-react';
import { AdminErrorBanner, AlertBanner, Button, InlineConfirm, LoadingState, SectionCard, SegmentedControl } from '../../components/ui';
import { AdminActiveBroadcastCard, BROADCAST_ALERT_TONES, type BroadcastType } from './AdminActiveBroadcastCard';
import { formatAdminDateTime, toIsoOrNull } from './adminFormatters';
import type { useComunicado } from './SuperAdminBroadcastTab';
import { CamposComunicado } from './CamposComunicado';

const TYPE_OPTIONS: ReadonlyArray<{ id: BroadcastType; label: string }> = [
  { id: 'info', label: 'Informativo' },
  { id: 'warning', label: 'Advertencia' },
  { id: 'success', label: 'Novedad' }
];

export function ComunicadoGlobal(estado: ReturnType<typeof useComunicado>) {
  const {
    canManage, publishBtnRef, currentBroadcast, isLoading, isError, refetch, title, message,
    type, setType, expiresAtInput, pendingPayload, setPendingPayload, cancelPending,
    publishMutation, clearMutation, isPending, handleSaveBroadcast
  } = estado;

  return (
    <SectionCard as="div" bodyClassName="space-y-4">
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
        <LoadingState title="Consultando comunicado activo en la plataforma..." />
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
          <CamposComunicado {...estado} />

          {(title.trim() || message.trim()) && (
            <div role="region" aria-label="Vista previa del comunicado">
              <AlertBanner
                tone={BROADCAST_ALERT_TONES[type]}
                liveMode="none"
                title={
                  <>
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700">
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
            <InlineConfirm
              tone="warning"
              message="¿Publicar este comunicado global para todos los usuarios activos? El cintillo aparecerá de inmediato en todas las sesiones del despacho."
              cancelLabel="Cancelar"
              confirmLabel={publishMutation.isPending ? 'Publicando...' : 'Confirmar y Publicar'}
              busy={publishMutation.isPending}
              onCancel={cancelPending}
              onConfirm={() => publishMutation.mutate(pendingPayload)}
              className="w-full justify-between"
            />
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
    </SectionCard>
  );
}
