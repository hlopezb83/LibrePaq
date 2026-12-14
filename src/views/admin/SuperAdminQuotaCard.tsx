import { useId, useLayoutEffect } from 'react';
import { Gauge, Lock, RotateCcw, Save, Sparkles } from 'lucide-react';
import { AdminErrorBanner, AlertBanner, Button, FormField, Input, Select, Textarea } from '../../components/ui';
import type { WorkspacePlanTier } from '../../shared/admin-types';
import {
  MAX_CFDIS_LIMIT,
  MAX_COMPANIES_LIMIT,
  MAX_STORAGE_MB_LIMIT,
  PLAN_OPTIONS,
  useWorkspaceQuotaForm
} from './useWorkspaceQuotaForm';

const PLAN_LABELS: Record<WorkspacePlanTier, string> = {
  FREE: 'Gratuito (FREE)',
  PRO: 'Pro',
  DESPACHO: 'Despacho',
  ENTERPRISE: 'Empresarial'
};

export interface SuperAdminQuotaCardProps {
  workspaceId: string;
  userId?: string;
  canEdit: boolean;
  locked?: boolean;
  onStateChange?: (state: { isDirty: boolean; isSaving: boolean }) => void;
}

export function SuperAdminQuotaCard({ workspaceId, userId, canEdit, locked = false, onStateChange }: SuperAdminQuotaCardProps) {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const planTierId = `${baseId}-planTier`;
  const maxCompaniesId = `${baseId}-maxCompanies`;
  const maxCfdisId = `${baseId}-maxCfdisPerMonth`;
  const maxStorageId = `${baseId}-maxStorageMb`;
  const storageHintId = `${baseId}-maxStorageMb-hint`;
  const notesId = `${baseId}-notes`;

  const {
    quotaQuery, editable, planTier, setPlanTier, maxCompaniesInput, setMaxCompaniesInput,
    maxCfdisInput, setMaxCfdisInput, maxStorageInput, setMaxStorageInput,
    notes, setNotes, isDirty, companiesValid, cfdisValid, storageValid,
    validationError, isValid, isSaving, handleSubmit, applyPlanPreset, handleDiscard
  } = useWorkspaceQuotaForm({ workspaceId, userId, canEdit: canEdit && !locked });

  useLayoutEffect(() => {
    onStateChange?.({ isDirty, isSaving });
  }, [isDirty, isSaving, onStateChange]);

  const disabled = !editable || isSaving;
  const saveTitle = !canEdit
    ? 'Permiso de solo lectura: no tienes autorización para modificar cuotas'
    : quotaQuery.isError
      ? 'Reintenta cargar la cuota actual antes de guardar'
      : !isValid && validationError
        ? validationError
        : !isDirty
          ? 'No hay cambios pendientes por guardar'
          : undefined;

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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField htmlFor={planTierId} label="Plan">
              <Select
                size="sm"
                id={planTierId}
                name="planTier"
                value={planTier}
                onChange={(e) => setPlanTier(e.target.value as WorkspacePlanTier)}
                disabled={disabled}
                className="font-semibold"
              >
                {PLAN_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{PLAN_LABELS[opt.value]}</option>
                ))}
              </Select>
            </FormField>

            <FormField htmlFor={maxCompaniesId} label="Máx. empresas (RFC)">
              <Input
                size="sm"
                id={maxCompaniesId}
                name="maxCompanies"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_COMPANIES_LIMIT}
                value={maxCompaniesInput}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => setMaxCompaniesInput(e.target.value)}
                aria-invalid={!companiesValid}
                disabled={disabled}
                className="font-mono tabular-nums"
              />
            </FormField>

            <FormField htmlFor={maxCfdisId} label="Máx. CFDIs / mes">
              <Input
                size="sm"
                id={maxCfdisId}
                name="maxCfdisPerMonth"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_CFDIS_LIMIT}
                value={maxCfdisInput}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => setMaxCfdisInput(e.target.value)}
                aria-invalid={!cfdisValid}
                disabled={disabled}
                className="font-mono tabular-nums"
              />
            </FormField>

            <FormField htmlFor={maxStorageId} label="Almacenamiento (MB)" hint="Mín. 10 MB" hintId={storageHintId}>
              <Input
                size="sm"
                id={maxStorageId}
                name="maxStorageMb"
                type="number"
                inputMode="numeric"
                min={10}
                max={MAX_STORAGE_MB_LIMIT}
                value={maxStorageInput}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => setMaxStorageInput(e.target.value)}
                aria-invalid={!storageValid}
                aria-describedby={storageHintId}
                disabled={disabled}
                className="font-mono tabular-nums"
              />
            </FormField>
          </div>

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
