import { useId, useLayoutEffect } from 'react';
import { useWorkspaceQuotaForm } from './useWorkspaceQuotaForm';
import { CuotaDespacho } from './CuotaDespacho';

export interface SuperAdminQuotaCardProps {
  workspaceId: string;
  userId?: string;
  canEdit: boolean;
  locked?: boolean;
  onStateChange?: (state: { isDirty: boolean; isSaving: boolean }) => void;
}

export function useCuotaDespacho({ workspaceId, userId, canEdit, locked = false, onStateChange }: SuperAdminQuotaCardProps) {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const planTierId = `${baseId}-planTier`;
  const maxCompaniesId = `${baseId}-maxCompanies`;
  const maxCfdisId = `${baseId}-maxCfdisPerMonth`;
  const maxStorageId = `${baseId}-maxStorageMb`;
  const storageHintId = `${baseId}-maxStorageMb-hint`;
  const notesId = `${baseId}-notes`;

  const { editable, ...cuota } = useWorkspaceQuotaForm({ workspaceId, userId, canEdit: canEdit && !locked });
  const { quotaQuery, isDirty, validationError, isValid, isSaving } = cuota;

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

  return {
    canEdit, locked, headingId, planTierId, maxCompaniesId, maxCfdisId, maxStorageId, storageHintId,
    notesId, ...cuota, disabled, saveTitle
  };
}

export function SuperAdminQuotaCard(props: SuperAdminQuotaCardProps) {
  const estado = useCuotaDespacho(props);
  return <CuotaDespacho {...estado} />;
}
