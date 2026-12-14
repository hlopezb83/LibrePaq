import { useEffect, useState } from 'react';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { AccountWithBalance, VehicleCapType } from '../../shared/types';
import { useActivosFijos } from './useActivosFijos';
import { ActivosFijosContenido } from './ActivosFijosContenido';

export interface ActivosFijosTabProps {
  companyId: string;
  year: number;
  period?: number;
  accounts: AccountWithBalance[];
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function usePanelActivosFijos({
  companyId,
  year,
  period,
  accounts,
  isPeriodLocked = false,
  isReadOnlyClient: isReadOnlyClientProp = false,
  onFeedback,
  onDirtyChange
}: ActivosFijosTabProps) {
  const { activeCompany, isReadOnlyClient, isReadOnlySupportMode, canManageFiscalConfig } = useCompany();
  const toast = useToast();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const isWriteLocked = isPeriodLocked || isReadOnly;
  const lockTitle = isReadOnly ? 'Modo solo lectura' : 'Periodo fiscal bloqueado ante el SAT';
  const [confirmDepPoliza, setConfirmDepPoliza] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);
  const depLock = useSubmitLock();
  const formLock = useSubmitLock();

  const fa = useActivosFijos({
    companyId,
    year,
    period,
    accounts,
    isPeriodLocked,
    isReadOnlyClient: isReadOnly,
    onFeedback
  });

  const depMensual = fa.fixedAssetsData?.totals.totalDepreciacionMensualContable ?? 0;
  const noDepAmount = depMensual <= 0;

  const editingAsset = fa.editingAssetId
    ? fa.fixedAssetsData?.assets.find((a) => a.id === fa.editingAssetId)
    : undefined;
  const isFormDirty = editingAsset
    ? fa.assetCode !== editingAsset.codigo ||
      fa.assetName !== editingAsset.nombre ||
      fa.assetCat !== editingAsset.categoria ||
      fa.vehicleCapType !== ((editingAsset.vehicleCapType as VehicleCapType) || 'AUTO_COMBUSTION') ||
      fa.assetDate !== editingAsset.fechaAdquisicion ||
      fa.assetMoi !== String(editingAsset.montoOriginalInversion) ||
      fa.assetRate !== String(editingAsset.tasaAnualPct) ||
      fa.mesesDepreciadosPrevios !== String(editingAsset.mesesDepreciadosPrevios) ||
      fa.assetStatus !== editingAsset.estatus ||
      fa.assetInpcAdq !== String(editingAsset.inpcAdquisicion) ||
      fa.assetInpcUso !== String(editingAsset.inpcMedioPeriodo)
    : Boolean(fa.editingAssetId) || fa.assetName.trim() !== '' || fa.assetMoi.trim() !== '';

  useEffect(() => {
    onDirtyChange?.(isFormDirty);
    return () => onDirtyChange?.(false);
  }, [isFormDirty, onDirtyChange]);

  useEffect(() => {
    if (!fa.genDepPolizaMutation.isPending) depLock.release();
  }, [fa.genDepPolizaMutation.isPending, depLock]);

  useEffect(() => {
    if (!fa.createAssetMutation.isPending && !fa.updateAssetMutation.isPending) formLock.release();
  }, [fa.createAssetMutation.isPending, fa.updateAssetMutation.isPending, formLock]);

  return {
    companyId, year, period, accounts, isPeriodLocked, onFeedback, activeCompany,
    canManageFiscalConfig, toast, isReadOnly, isWriteLocked, lockTitle, confirmDepPoliza,
    setConfirmDepPoliza, isExportingXlsx, setIsExportingXlsx, depLock, formLock, fa,
    depMensual, noDepAmount
  };
}

export function ActivosFijosTab(props: ActivosFijosTabProps) {
  const estado = usePanelActivosFijos(props);
  return <ActivosFijosContenido {...estado} />;
}
