import { Button, FormField, Input, Textarea } from '../../components/ui';
import { toDatetimeLocalValue } from './adminFormatters';
import type { useComunicado } from './SuperAdminBroadcastTab';

const EXPIRATION_PRESETS = [
  { label: '+2 h', hours: 2 },
  { label: '+24 h', hours: 24 },
  { label: '+7 días', hours: 24 * 7 }
] as const;

export function CamposComunicado(estado: ReturnType<typeof useComunicado>) {
  const {
    title, setTitle, message, setMessage, expiresAtInput, setExpiresAtInput, pendingPayload,
    setPendingPayload, isPending
  } = estado;
  return (
    <>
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
    </>
  );
}
