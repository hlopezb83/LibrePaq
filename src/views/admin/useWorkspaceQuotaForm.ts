import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useToast } from '../../context/ToastContext';
import type { WorkspacePlanTier, WorkspaceQuotaPayload } from '../../shared/admin-types';

export const PLAN_OPTIONS: ReadonlyArray<{ value: WorkspacePlanTier; label: string }> = [
  { value: 'FREE', label: 'FREE' },
  { value: 'PRO', label: 'PRO' },
  { value: 'DESPACHO', label: 'DESPACHO' },
  { value: 'ENTERPRISE', label: 'ENTERPRISE' }
];

const PLAN_PRESETS: Record<WorkspacePlanTier, { maxCompanies: number; maxCfdisPerMonth: number; maxStorageMb: number }> = {
  FREE: { maxCompanies: 3, maxCfdisPerMonth: 500, maxStorageMb: 250 },
  PRO: { maxCompanies: 10, maxCfdisPerMonth: 3000, maxStorageMb: 1024 },
  DESPACHO: { maxCompanies: 50, maxCfdisPerMonth: 15000, maxStorageMb: 5120 },
  ENTERPRISE: { maxCompanies: 250, maxCfdisPerMonth: 100000, maxStorageMb: 25600 }
};

export const MAX_COMPANIES_LIMIT = 10_000;
export const MAX_CFDIS_LIMIT = 10_000_000;
export const MAX_STORAGE_MB_LIMIT = 10_000_000;

interface QuotaDraft {
  planTier: WorkspacePlanTier;
  maxCompaniesInput: string;
  maxCfdisInput: string;
  maxStorageInput: string;
  notes: string;
}

function parseQuotaInt(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  const n = Number(trimmed);
  return Number.isInteger(n) ? n : Number.NaN;
}

export function useWorkspaceQuotaForm({
  workspaceId,
  userId,
  canEdit
}: {
  workspaceId: string;
  userId?: string;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const queryKey = ['admin-workspace-quota', workspaceId] as const;
  const quotaQuery = useQuery({
    queryKey,
    queryFn: async () => {
      const quota = await apiClient.getWorkspaceQuota(workspaceId);
      if (quota?.workspaceId !== workspaceId) throw new Error('No se pudo verificar la cuota del despacho.');
      return quota;
    },
    refetchOnMount: 'always',
    retry: false
  });

  // Conservar solo las ediciones del operador. Una relectura no debe sustituirlas
  // ni convertir los límites anteriores en cambios pendientes.
  const [draft, setDraft] = useState<Partial<QuotaDraft>>({});
  const current = quotaQuery.data;
  const baseline = {
    planTier: current?.planTier,
    maxCompaniesInput: String(current?.maxCompanies ?? ''),
    maxCfdisInput: String(current?.maxCfdisPerMonth ?? ''),
    maxStorageInput: String(current?.maxStorageMb ?? ''),
    notes: current?.notes ?? ''
  };
  const { planTier, maxCompaniesInput, maxCfdisInput, maxStorageInput, notes } = { ...baseline, ...draft };
  const isDirty = Boolean(current) && (
    planTier !== baseline.planTier ||
    maxCompaniesInput.trim() !== baseline.maxCompaniesInput ||
    maxCfdisInput.trim() !== baseline.maxCfdisInput ||
    maxStorageInput.trim() !== baseline.maxStorageInput ||
    notes.trim() !== baseline.notes.trim()
  );
  const editable = canEdit && quotaQuery.isSuccess && quotaQuery.fetchStatus === 'idle';

  const parsedCompanies = parseQuotaInt(maxCompaniesInput);
  const parsedCfdis = parseQuotaInt(maxCfdisInput);
  const parsedStorage = parseQuotaInt(maxStorageInput);
  const companiesValid = Number.isFinite(parsedCompanies) && parsedCompanies >= 1 && parsedCompanies <= MAX_COMPANIES_LIMIT;
  const cfdisValid = Number.isFinite(parsedCfdis) && parsedCfdis >= 1 && parsedCfdis <= MAX_CFDIS_LIMIT;
  const storageValid = Number.isFinite(parsedStorage) && parsedStorage >= 10 && parsedStorage <= MAX_STORAGE_MB_LIMIT;
  const validationError = !companiesValid
    ? `Máx. empresas debe ser un número entero entre 1 y ${MAX_COMPANIES_LIMIT.toLocaleString('es-MX')}.`
    : !cfdisValid
      ? `Máx. CFDIs / mes debe ser un número entero entre 1 y ${MAX_CFDIS_LIMIT.toLocaleString('es-MX')}.`
      : !storageValid
        ? `Almacenamiento debe ser un número entero entre 10 y ${MAX_STORAGE_MB_LIMIT.toLocaleString('es-MX')} MB.`
        : null;
  const isValid = validationError === null;

  // Bloquear el expediente en el mismo evento de envío, antes de que se publique la mutación.
  const [isSaving, setIsSaving] = useState(false);
  const saveMutation = useMutation({
    onSettled: () => setIsSaving(false),
    mutationFn: (payload: WorkspaceQuotaPayload) => apiClient.upsertWorkspaceQuota(workspaceId, payload),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKey, saved);
      setDraft({});
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs-paginated'] });
      toast.success('Cuota actualizada', 'Los límites del despacho se guardaron correctamente.');
    },
    onError: (err: unknown) => {
      toast.error(
        'No se pudo guardar la cuota',
        toFriendlyErrorMessage(err, 'Error inesperado al actualizar límites.')
      );
    }
  });

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editable || !planTier || !isDirty || !isValid || isSaving) return;
    setIsSaving(true);
    saveMutation.mutate({
      userId: userId ?? quotaQuery.data?.userId ?? null,
      planTier,
      maxCompanies: parsedCompanies,
      maxCfdisPerMonth: parsedCfdis,
      maxStorageMb: parsedStorage,
      notes: notes.trim() || null
    });
  };

  const update = (change: Partial<QuotaDraft>) => {
    setDraft((old) => {
      const next = { ...old, ...change };
      const fields: (keyof QuotaDraft)[] = ['planTier', 'maxCompaniesInput', 'maxCfdisInput', 'maxStorageInput', 'notes'];
      for (const field of fields) {
        if (next[field] === baseline[field]) delete next[field];
      }
      return next;
    });
  };

  const applyPlanPreset = () => {
    if (!editable || !planTier || isSaving) return;
    const preset = PLAN_PRESETS[planTier];
    update({
      maxCompaniesInput: String(preset.maxCompanies),
      maxCfdisInput: String(preset.maxCfdisPerMonth),
      maxStorageInput: String(preset.maxStorageMb)
    });
  };

  return {
    quotaQuery,
    editable,
    planTier,
    setPlanTier: (value: WorkspacePlanTier) => update({ planTier: value }),
    maxCompaniesInput,
    setMaxCompaniesInput: (value: string) => update({ maxCompaniesInput: value }),
    maxCfdisInput,
    setMaxCfdisInput: (value: string) => update({ maxCfdisInput: value }),
    maxStorageInput,
    setMaxStorageInput: (value: string) => update({ maxStorageInput: value }),
    notes,
    setNotes: (value: string) => update({ notes: value }),
    isDirty,
    companiesValid,
    cfdisValid,
    storageValid,
    validationError,
    isValid,
    isSaving,
    handleSubmit,
    applyPlanPreset,
    handleDiscard: () => setDraft({})
  };
}
