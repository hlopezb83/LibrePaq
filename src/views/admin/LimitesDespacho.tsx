import { FormField, Input, Select } from '../../components/ui';
import type { WorkspacePlanTier } from '../../shared/admin-types';
import { MAX_CFDIS_LIMIT, MAX_COMPANIES_LIMIT, MAX_STORAGE_MB_LIMIT, PLAN_OPTIONS } from './useWorkspaceQuotaForm';
import type { useCuotaDespacho } from './SuperAdminQuotaCard';

const PLAN_LABELS: Record<WorkspacePlanTier, string> = {
  FREE: 'Gratuito (FREE)',
  PRO: 'Pro',
  DESPACHO: 'Despacho',
  ENTERPRISE: 'Empresarial'
};

export function LimitesDespacho(estado: ReturnType<typeof useCuotaDespacho>) {
  const {
    planTierId, maxCompaniesId, maxCfdisId, maxStorageId, storageHintId, planTier,
    setPlanTier, maxCompaniesInput, setMaxCompaniesInput, maxCfdisInput, setMaxCfdisInput,
    maxStorageInput, setMaxStorageInput, companiesValid, cfdisValid, storageValid, disabled
  } = estado;
  return (
    <>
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
    </>
  );
}
