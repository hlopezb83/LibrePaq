import { RotateCcw, Save } from 'lucide-react';
import { Button, FormField, Input } from '../../components/ui';
import type { Dia17SyncComparison } from '../../shared/engine/dia17-annual-sync';
import { PapelDia17IsrFields } from './PapelDia17IsrFields';

export interface PapelDia17DraftParams {
  coefUtilidad: string;
  perdidasAmortizar: string;
  pagosPrevios: string;
  ptuPagadaEjercicio: string;
  ivaSaldoFavor: string;
  ivaRetEnteradoAnt: string;
  tcCierreUsd: string;
}

export interface PapelDia17ParamsFormProps {
  isResico: boolean;
  isResicoPf: boolean;
  isPfGeneral: boolean;
  isWriteLocked: boolean;
  lockTitle: string;
  draftParams: PapelDia17DraftParams;
  updateDraftField: (field: keyof PapelDia17DraftParams, val: string) => void;
  normalizeDraftField: (field: keyof PapelDia17DraftParams, minDecimals?: number) => void;
  hasUnsavedParams: boolean;
  coefError?: string;
  tcUsdError?: string;
  hasValidationError?: boolean;
  isSaving: boolean;
  onSave: () => void;
  onReset: () => void;
  lossSync?: Dia17SyncComparison;
  onSyncLosses?: () => void;
}

export function PapelDia17ParamsForm({
  isResico,
  isResicoPf,
  isPfGeneral,
  isWriteLocked,
  lockTitle,
  draftParams,
  updateDraftField,
  normalizeDraftField,
  hasUnsavedParams,
  coefError,
  tcUsdError,
  hasValidationError = false,
  isSaving,
  onSave,
  onReset,
  lossSync,
  onSyncLosses
}: PapelDia17ParamsFormProps) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!isWriteLocked && hasUnsavedParams && !hasValidationError) onSave();
      }}
      className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${
        isResicoPf ? 'xl:grid-cols-4' : isPfGeneral ? 'xl:grid-cols-4' : 'xl:grid-cols-4'
      } items-end gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs`}
    >
      <PapelDia17IsrFields
        isResico={isResico} isResicoPf={isResicoPf} isPfGeneral={isPfGeneral} isWriteLocked={isWriteLocked}
        lockTitle={lockTitle} draftParams={draftParams} updateDraftField={updateDraftField}
        normalizeDraftField={normalizeDraftField} coefError={coefError} lossSync={lossSync}
        onSyncLosses={onSyncLosses}
      />

      <FormField label="Saldo a Favor IVA Ant. ($)" htmlFor="dia17-iva-saldo-favor">
        <Input
          id="dia17-iva-saldo-favor"
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isWriteLocked}
          title={isWriteLocked ? lockTitle : 'Saldo a favor de IVA de meses previos por acreditar (Art. 6 LIVA)'}
          value={draftParams.ivaSaldoFavor}
          onChange={(e) => updateDraftField('ivaSaldoFavor', e.target.value)}
          onBlur={() => normalizeDraftField('ivaSaldoFavor')}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="IVA Ret. Enterado M-1 (Art. 5-IV)" htmlFor="dia17-iva-ret-enterado">
        <Input
          id="dia17-iva-ret-enterado"
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isWriteLocked}
          title={isWriteLocked ? lockTitle : 'IVA retenido enterado en el mes anterior acreditable en este periodo (Art. 5 fracc. IV LIVA)'}
          value={draftParams.ivaRetEnteradoAnt}
          onChange={(e) => updateDraftField('ivaRetEnteradoAnt', e.target.value)}
          onBlur={() => normalizeDraftField('ivaRetEnteradoAnt')}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="TC Cierre USD (DOF)" htmlFor="dia17-tc-cierre-usd" error={tcUsdError}>
        <Input
          id="dia17-tc-cierre-usd"
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isWriteLocked}
          title={isWriteLocked ? lockTitle : 'Tipo de cambio oficial publicado por el Diario Oficial de la Federación (DOF) al cierre de mes'}
          value={draftParams.tcCierreUsd}
          onChange={(e) => updateDraftField('tcCierreUsd', e.target.value)}
          onBlur={() => normalizeDraftField('tcCierreUsd')}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <div
        className={`flex items-end justify-end gap-1.5 ${
          isResicoPf
            ? 'sm:col-span-2 lg:col-span-1'
            : isPfGeneral
              ? 'xl:col-span-1'
              : 'sm:col-span-2 lg:col-span-3 xl:col-span-1'
        }`}
      >
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={isSaving}
          disabled={isWriteLocked || !hasUnsavedParams || hasValidationError}
          title={
            isWriteLocked
              ? lockTitle
              : hasValidationError
                ? (coefError || tcUsdError)
                : !hasUnsavedParams
                  ? 'Modifica al menos un parámetro para recalcular'
                  : 'Aplicar parámetros y recalcular cédula Día 17'
          }
          leftIcon={<Save className="w-3.5 h-3.5" aria-hidden="true" />}
          className="flex-1"
        >
          <span>{isSaving ? 'Aplicando...' : 'Recalcular'}</span>
        </Button>
        {hasUnsavedParams && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isWriteLocked}
            onClick={onReset}
            title={isWriteLocked ? lockTitle : 'Descartar cambios sin guardar'}
            aria-label="Descartar cambios de parámetros fiscales"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>
    </form>
  );
}
