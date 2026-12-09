import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Loader2, MailCheck } from 'lucide-react';
import { AlertBanner, Checkbox, FormField, SectionCard, Select } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { formatShortDate } from '../../lib/formatters';
import type { FielCredentialStatus, SatAutoSyncFrequency } from '../../shared/types';

export interface AjustesEfirmaAutoSyncCardProps {
  companyId: string;
  fielStatus?: FielCredentialStatus | null;
  isDemoCompany: boolean;
  isReadOnly: boolean;
}

export function AjustesEfirmaAutoSyncCard({
  companyId,
  fielStatus,
  isDemoCompany,
  isReadOnly
}: AjustesEfirmaAutoSyncCardProps) {
  const toast = useToast();
  const queryClient = useQueryClient();

  const canConfigure = Boolean(
    !isDemoCompany && fielStatus?.hasCredentials && fielStatus?.hasPrivateKey && !fielStatus?.isExpired
  );
  const enabled = Boolean(fielStatus?.autoSyncEnabled);
  const frequency: SatAutoSyncFrequency = fielStatus?.autoSyncFrequency || 'WEEKLY';

  const mutation = useMutation({
    mutationFn: (vars: { enabled: boolean; frequency: SatAutoSyncFrequency }) =>
      apiClient.updateFielAutoSync({ companyId, ...vars }),
    onSuccess: (_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['fiel-status', companyId] });
      toast.success(
        vars.enabled ? 'Descarga automática activada' : 'Descarga automática pausada',
        vars.enabled
          ? 'Te avisaremos por correo cada vez que haya nuevos XMLs del SAT en tu Bóveda ADD.'
          : 'Puedes volver a activarla cuando lo necesites.'
      );
    },
    onError: (err) => {
      toast.error('No se pudo guardar la programación', toFriendlyErrorMessage(err));
    }
  });

  if (!fielStatus?.hasCredentials || !fielStatus?.hasPrivateKey || fielStatus.isExpired) {
    return null;
  }

  return (
    <SectionCard as="div" bodyClassName="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <CalendarClock className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
          <span>Descarga Automática SAT</span>
        </h3>
        {mutation.isPending && (
          <span role="status" aria-live="polite" className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700">
            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
            <span>Guardando...</span>
          </span>
        )}
      </div>

      {fielStatus.autoSyncPausedReason && (
        <AlertBanner tone="warning" title="Programación pausada automáticamente">
          <span className="block text-[11px]">{fielStatus.autoSyncPausedReason}</span>
        </AlertBanner>
      )}

      <Checkbox
        id="efirma-auto-sync-toggle"
        checked={enabled}
        disabled={isReadOnly || !canConfigure || mutation.isPending}
        title={
          isReadOnly
            ? 'Modo solo lectura: no puedes modificar la programación SAT'
            : isDemoCompany
              ? 'Disponible en empresas reales registradas con e.firma vigente'
              : mutation.isPending
                ? 'Guardando programación SAT...'
                : undefined
        }
        onChange={(checked) => mutation.mutate({ enabled: checked, frequency })}
        label="Descargar CFDIs automáticamente con mi e.firma"
        description={
          isDemoCompany
            ? 'Disponible en empresas reales registradas con e.firma vigente.'
            : 'Consulta días cerrados sin traslape y respeta tus candados de periodo.'
        }
      />

      {enabled && (
        <div className="space-y-2.5 pt-1 border-t border-slate-200">
          <FormField htmlFor="efirma-auto-sync-freq" label="Frecuencia de ejecución">
            <Select
              id="efirma-auto-sync-freq"
              size="sm"
              disabled={isReadOnly || mutation.isPending}
              title={isReadOnly ? 'Modo solo lectura' : mutation.isPending ? 'Guardando frecuencia...' : undefined}
              value={frequency}
              onChange={(e) =>
                mutation.mutate({ enabled: true, frequency: e.target.value as SatAutoSyncFrequency })
              }
            >
              <option value="WEEKLY">Semanal + Cierre de mes (Recomendada)</option>
              <option value="BIWEEKLY">Quincenal (días 2 y 16 a las 05:00 MX)</option>
              <option value="DAILY">Diaria (día anterior a las 05:00 MX)</option>
            </Select>
          </FormField>

          <div className="text-[11px] text-slate-600 space-y-1">
            {fielStatus.lastAutoSyncEndDate && (
              <div>
                <span className="font-semibold text-slate-700">Último corte cubierto:</span>{' '}
                <span className="font-mono tabular-nums">{formatShortDate(fielStatus.lastAutoSyncEndDate)}</span>
              </div>
            )}
            {fielStatus.nextAutoSyncAt && (
              <div>
                <span className="font-semibold text-slate-700">Próxima descarga:</span>{' '}
                <span className="font-mono tabular-nums">{formatShortDate(fielStatus.nextAutoSyncAt.slice(0, 10))}</span>
              </div>
            )}
            <p className="flex items-start gap-1.5 text-slate-600 pt-0.5">
              <MailCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Recibirás un correo en cuanto lleguen XMLs nuevos a la Bóveda ADD.</span>
            </p>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
