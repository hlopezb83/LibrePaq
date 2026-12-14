import { Lock, RotateCcw, Save } from 'lucide-react';
import { AlertBanner, Button, Input, SectionCard, StatusBadge } from '../../components/ui';
import { sanitizeDecimalInput } from '../../lib/decimal-input';
import { fromCents } from '../../shared/accounting-engine';
import { DeclaracionAnualSyncBanners } from './DeclaracionAnualSyncBanners';
import type { useDatosAnuales } from './DeclaracionAnualInputsCard';
import { parseDraftNumber } from './camposDeclaracionAnual';

export function FormularioAnual(estado: ReturnType<typeof useDatosAnuales>) {
  const {
    inputs, isSaving, isReadOnly, provisionalSync, suggestedCucaAportacionesCents,
    onSyncDia17Provisional, drafts, setDrafts, validationError, setValidationError,
    isPersonaFisica, isPfResico, visibleFields, isDirty, handleDiscard, lastSavedText,
    handleSubmit
  } = estado;

  if (isPfResico) {
    return (
      <AlertBanner tone="info" title="RESICO Persona Física (Art. 113-F LISR)">
        El cálculo anual se determina directamente sobre los ingresos efectivamente cobrados (sin ajuste por inflación INPC, CUCA ni CUFIN).
      </AlertBanner>
    );
  }
  return (
    <SectionCard as="div" className="no-print">
      <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              {isPersonaFisica
                ? `Parámetros Anuales Persona Física (${inputs.ejercicio})`
                : `Parámetros Anuales, INPC, CUCA y CUFIN (${inputs.ejercicio})`}
            </h3>
            {isDirty && (
              <span role="status">
                <StatusBadge tone="amber">Cambios sin guardar</StatusBadge>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600">
            Captura los saldos para recalcular la Declaración Anual.
            {lastSavedText && <span className="ml-1.5 font-medium text-slate-700">• Último guardado: {lastSavedText}</span>}
          </p>
        </div>
        <div className="hidden sm:flex items-center gap-2">
          {isDirty && !isReadOnly && (
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={isSaving}
              onClick={handleDiscard}
              leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Descartar
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={isSaving}
            disabled={isReadOnly || (!isDirty && !isSaving)}
            title={isReadOnly ? 'Modo solo lectura' : !isDirty && !isSaving ? 'Sin cambios por guardar' : undefined}
            leftIcon={<Save className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {isSaving ? 'Guardando...' : 'Guardar y Recalcular'}
          </Button>
        </div>
      </div>

      <DeclaracionAnualSyncBanners
        ejercicio={inputs.ejercicio}
        isPersonaFisica={isPersonaFisica}
        isReadOnly={isReadOnly}
        isSyncing={isSaving}
        provisionalSync={provisionalSync}
        onSyncDia17Provisional={onSyncDia17Provisional}
        showCucaSuggestion={inputs.aportacionesCapital === 0 && parseDraftNumber(drafts.aportacionesCapital) === 0}
        suggestedCucaAportacionesCents={suggestedCucaAportacionesCents}
        onApplyCucaSuggestion={() =>
          setDrafts((prev) => ({
            ...prev,
            aportacionesCapital: fromCents(suggestedCucaAportacionesCents).toFixed(2)
          }))
        }
      />

      {isReadOnly && (
        <AlertBanner tone="warning" icon={<Lock className="w-4 h-4" aria-hidden="true" />}>
          Modo solo lectura: los parámetros anuales no pueden modificarse en esta sesión.
        </AlertBanner>
      )}

      {validationError && (
        <AlertBanner tone="danger">
          <span className="font-semibold">{validationError}</span>
        </AlertBanner>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {visibleFields.map((field) => {
          const inputId = `annual-input-${field.key}`;
          const hintId = `${inputId}-hint`;
          const maxDec = field.key.startsWith('inpc') ? 4 : 2;
          const isInpcInvalid =
            !isPersonaFisica &&
            (field.key === 'inpcCierreAnterior' || field.key === 'inpcCierreActual') &&
            parseDraftNumber(drafts[field.key], maxDec) <= 0;
          const effectiveHint = isPersonaFisica && field.pfHint ? field.pfHint : field.hint;
          const noteId = field.exampleNote ? `${inputId}-note` : undefined;
          return (
            <div key={field.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={inputId} className="text-xs font-semibold text-slate-800">{field.label}</label>
                <span id={hintId} className="text-[11px] font-medium text-slate-600">{field.unit} • {effectiveHint}</span>
              </div>
              <Input
                id={inputId}
                type="text"
                inputMode="decimal"
                disabled={isReadOnly}
                aria-invalid={isInpcInvalid || undefined}
                aria-describedby={noteId ? `${hintId} ${noteId}` : hintId}
                value={drafts[field.key]}
                onChange={(e) => {
                  const nextVal = sanitizeDecimalInput(e.target.value, maxDec);
                  setValidationError(null);
                  setDrafts((prev) => ({ ...prev, [field.key]: nextVal }));
                }}
                onBlur={() => {
                  const parsed = parseDraftNumber(drafts[field.key], maxDec);
                  setDrafts((prev) => ({ ...prev, [field.key]: String(parsed) }));
                }}
                className={`bg-slate-50/50 focus-visible:bg-white font-mono tabular-nums text-right ${
                  isInpcInvalid ? 'border-red-500' : ''
                }`}
              />
              {field.exampleNote && (
                <p id={noteId} className="text-[11px] text-slate-600 leading-snug">
                  {field.exampleNote}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="sm:hidden pt-1 flex flex-col gap-2">
        {isDirty && !isReadOnly && (
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={isSaving}
            onClick={handleDiscard}
            leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
            className="w-full"
          >
            Descartar
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={isSaving}
          disabled={isReadOnly || (!isDirty && !isSaving)}
          title={isReadOnly ? 'Modo solo lectura' : !isDirty && !isSaving ? 'Sin cambios por guardar' : undefined}
          leftIcon={<Save className="w-3.5 h-3.5" aria-hidden="true" />}
          className="w-full"
        >
          {isSaving ? 'Guardando...' : 'Guardar y Recalcular'}
        </Button>
      </div>
      </form>
    </SectionCard>
  );
}
