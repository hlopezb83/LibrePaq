import { Gauge, Lock, RotateCcw, Save, Sparkles } from 'lucide-react';
import { AdminErrorBanner, AlertBanner, Button, FormField, Textarea } from '../../components/ui';
import type { useCuotaDespacho } from './SuperAdminQuotaCard';
import { LimitesDespacho } from './LimitesDespacho';

export function CuotaDespacho(estado: ReturnType<typeof useCuotaDespacho>) {
  const {
    canEdit, locked, headingId, notesId, quotaQuery, notes, setNotes, isDirty,
    validationError, isValid, isSaving, handleSubmit, applyPlanPreset, handleDiscard,
    disabled, saveTitle
  } = estado;

  return (
    <section
      aria-labelledby={headingId}
      className="bg-slate-50/80 border border-slate-200 rounded-xl p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
          <Gauge className="w-4 h-4 text-blue-600" aria-hidden="true" />
          Cuotas y Plan del Despacho
        </h3>
        <div className="flex items-center gap-2">
          {canEdit && quotaQuery.data && (
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              onClick={applyPlanPreset}
              leftIcon={<Sparkles className="w-3 h-3 text-blue-600" aria-hidden="true" />}
            >
              Aplicar sugeridos del plan
            </Button>
          )}
          {quotaQuery.isFetching && (
            <span role="status" className="text-[11px] text-slate-600">Consultando cuota…</span>
          )}
        </div>
      </div>

      {!canEdit && (
        <AlertBanner tone="warning" icon={<Lock className="w-3.5 h-3.5" aria-hidden="true" />}>
          Permiso de solo lectura: no tienes autorización para modificar cuotas o planes.
        </AlertBanner>
      )}

      {(quotaQuery.isError || quotaQuery.isPaused) && (
        <AdminErrorBanner
          message="No se pudo consultar la cuota del despacho. Reintenta la consulta antes de editar o guardar."
          onRetry={quotaQuery.isFetching || locked ? undefined : () => void quotaQuery.refetch()}
        />
      )}

      {quotaQuery.data && (
        <form onSubmit={handleSubmit} className="space-y-3">
          <LimitesDespacho {...estado} />

          {validationError && (
            <AlertBanner tone="danger" liveMode="alert">
              {validationError}
            </AlertBanner>
          )}

          <FormField htmlFor={notesId} label="Notas operativas">
            <Textarea
              id={notesId}
              name="notes"
              size="sm"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={disabled}
              placeholder="Acuerdo comercial, vigencia o exención temporal..."
            />
          </FormField>

          <div className="flex flex-wrap justify-end gap-2">
            {isDirty && canEdit && (
              <Button
                variant="secondary"
                size="sm"
                disabled={isSaving || locked}
                leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                onClick={handleDiscard}
              >
                Descartar
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={disabled || !isDirty || !isValid}
              loading={isSaving}
              title={saveTitle}
              leftIcon={<Save className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {isSaving ? 'Guardando...' : 'Guardar Cuota'}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
