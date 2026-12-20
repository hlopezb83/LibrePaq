import { useMutation } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { parseDecimalDraft } from '../../lib/decimal-input';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { type BajaIvaRatePct } from '../../shared/engine/fixed-assets.engine';
import { resolveFixedAssetDefaultAccounts } from './activosFijosHelpers';
import { useDatosActivosFijos } from './useDatosActivosFijos';
export { getEffectiveSatDepRate } from './useCapturaActivo';
import { useCapturaActivo } from './useCapturaActivo';

function sanitizeFinitePositive(val: number, fallback = 0): number {
  return Number.isFinite(val) && val >= 0 ? val : fallback;
}

export function useActivosFijos(params: Parameters<typeof useDatosActivosFijos>[0]) {
  const toast = useToast();
  const datos = useDatosActivosFijos(params);
  const {
    companyId, year, activePeriod, assertWritable, queryClient,
    affectableAccounts, loadingAssets, isErrorAssets, errorAssets, refetchAssets,
    customInpcEntries, hasDepPolizaThisPeriod, fixedAssetsData, resicoCapResult
  } = datos;
  const {
    editingAssetId, bajaModalAsset, setBajaModalAsset, assetCode, setAssetCode, assetName,
    setAssetName, assetCat, setAssetCat, vehicleCapType, setVehicleCapType, assetDate,
    assetMoi, setAssetMoi, assetRate, setAssetRate, mesesDepreciadosPrevios,
    setMesesDepreciadosPrevios, assetStatus, setAssetStatus, assetInpcAdq, assetInpcUso,
    isInpcModalOpen, setIsInpcModalOpen, confirmDepPoliza, setConfirmDepPoliza,
    setAssetInpcAdq, setAssetInpcUso, resetForm, handleDateChange, startEditAsset
  } = useCapturaActivo(datos);

  const invalidateAssetSideEffects = (scopes: ReadonlyArray<'fixed-assets' | 'annual-tax' | 'fiscal-workpaper'>) => {
    invalidateAccountingQueries(queryClient, scopes, companyId);
    void queryClient.invalidateQueries({ queryKey: ['fixed-assets', companyId] });
  };

  const createAssetMutation = useMutation({
    mutationFn: () => {
      assertWritable();
      const cleanMoi = sanitizeFinitePositive(parseDecimalDraft(assetMoi), 0);
      if (cleanMoi <= 0) throw new Error('El MOI debe ser un importe numérico mayor a cero.');
      const cleanInpcAdq = parseDecimalDraft(assetInpcAdq, 4);
      if (!Number.isFinite(cleanInpcAdq) || cleanInpcAdq <= 0) {
        throw new Error('El INPC de adquisición debe ser mayor a cero.');
      }
      const cleanInpcUso = parseDecimalDraft(assetInpcUso, 4);
      if (!Number.isFinite(cleanInpcUso) || cleanInpcUso <= 0) {
        throw new Error('El INPC medio del periodo debe ser mayor a cero.');
      }
      const { cuentaActivoCode, cuentaDepAcumCode, cuentaGastoDepCode } =
        resolveFixedAssetDefaultAccounts(assetCat, affectableAccounts);
      return apiClient.createFixedAsset({
        companyId, codigo: assetCode, nombre: assetName, categoria: assetCat, fechaAdquisicion: assetDate,
        montoOriginalInversion: cleanMoi, tasaAnualPct: Math.min(100, sanitizeFinitePositive(parseDecimalDraft(assetRate, 4), 0)),
        mesesDepreciadosPrevios: Math.floor(sanitizeFinitePositive(parseDecimalDraft(mesesDepreciadosPrevios, 0), 0)),
        inpcAdquisicion: cleanInpcAdq,
        inpcMedioPeriodo: cleanInpcUso,
        cuentaActivoCode, cuentaDepAcumCode, cuentaGastoDepCode,
        vehicleCapType: assetCat === 'TRANSPORTE_25' ? vehicleCapType : null
      });
    },
    onSuccess: () => {
      invalidateAssetSideEffects(['fixed-assets', 'annual-tax', 'fiscal-workpaper']);
      resetForm();
      toast.success('Activo fijo registrado', 'INPC oficial y meses depreciados previos guardados.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo registrar el activo fijo.'))
  });

  const updateAssetMutation = useMutation({
    mutationFn: () => {
      assertWritable();
      if (!editingAssetId) throw new Error('No hay activo seleccionado para editar.');
      const cleanMoi = sanitizeFinitePositive(parseDecimalDraft(assetMoi), 0);
      if (cleanMoi <= 0) throw new Error('El MOI debe ser un importe numérico mayor a cero.');
      const cleanInpcAdq = parseDecimalDraft(assetInpcAdq, 4);
      if (!Number.isFinite(cleanInpcAdq) || cleanInpcAdq <= 0) {
        throw new Error('El INPC de adquisición debe ser mayor a cero.');
      }
      const cleanInpcUso = parseDecimalDraft(assetInpcUso, 4);
      if (!Number.isFinite(cleanInpcUso) || cleanInpcUso <= 0) {
        throw new Error('El INPC medio del periodo debe ser mayor a cero.');
      }
      return apiClient.updateFixedAsset(
        editingAssetId,
        {
          codigo: assetCode, nombre: assetName, categoria: assetCat, fechaAdquisicion: assetDate,
          montoOriginalInversion: cleanMoi, tasaAnualPct: Math.min(100, sanitizeFinitePositive(parseDecimalDraft(assetRate, 4), 0)),
          mesesDepreciadosPrevios: Math.floor(sanitizeFinitePositive(parseDecimalDraft(mesesDepreciadosPrevios, 0), 0)),
          inpcAdquisicion: cleanInpcAdq,
          inpcMedioPeriodo: cleanInpcUso,
          estatus: assetStatus, vehicleCapType: assetCat === 'TRANSPORTE_25' ? vehicleCapType : null
        },
        year, activePeriod
      );
    },
    onSuccess: () => {
      invalidateAssetSideEffects(['fixed-assets', 'annual-tax', 'fiscal-workpaper']);
      resetForm();
      toast.success('Activo fijo actualizado correctamente.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo actualizar el activo fijo.'))
  });

  const retireAssetMutation = useMutation({
    mutationFn: async (payload: { assetId: string; fechaBaja: string; precioVenta: number; generatePoliza: boolean; cuentaCobroCode: string; ivaRatePct?: BajaIvaRatePct }) => {
      assertWritable();
      return apiClient.retireFixedAsset(payload.assetId, payload);
    },
    onSuccess: () => {
      setBajaModalAsset(null);
      invalidateAccountingQueries(queryClient, ['fixed-assets', 'polizas', 'accounts', 'account-ledger', 'reports', 'dashboard', 'annual-tax', 'auxiliares-diario', 'fiscal-workpaper'], companyId);
      void queryClient.invalidateQueries({ queryKey: ['fixed-assets', companyId] });
      toast.success('Baja / enajenación de activo fijo registrada correctamente.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo dar de baja el activo fijo.'))
  });

  const deleteAssetMutation = useMutation({
    mutationFn: (id: string) => {
      assertWritable();
      return apiClient.deleteFixedAsset(id);
    },
    onSuccess: () => {
      invalidateAssetSideEffects(['fixed-assets', 'annual-tax', 'fiscal-workpaper']);
      toast.success('Activo fijo eliminado del catálogo.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo eliminar el activo fijo.'))
  });

  const genDepPolizaMutation = useMutation({
    mutationFn: () => {
      assertWritable();
      return apiClient.generateDepreciationPoliza(companyId, year, activePeriod);
    },
    onSuccess: () => {
      invalidateAccountingQueries(
        queryClient,
        ['fixed-assets', 'polizas', 'accounts', 'account-ledger', 'reports', 'dashboard', 'annual-tax', 'auxiliares-diario', 'fiscal-workpaper', 'sat-xml'],
        companyId
      );
      void queryClient.invalidateQueries({ queryKey: ['fixed-assets', companyId] });
      toast.success('Póliza de depreciación generada', 'Meses depreciados actualizados (+1).');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo generar la póliza de depreciación.'))
  });

  return {
    activePeriod, hasDepPolizaThisPeriod, fixedAssetsData, resicoCapResult, loadingAssets, isErrorAssets, errorAssets, refetchAssets,
    editingAssetId, startEditAsset, cancelEditAsset: resetForm,
    assetCode, setAssetCode, assetName, setAssetName, assetCat, setAssetCat, vehicleCapType, setVehicleCapType,
    customInpcEntries, bajaModalAsset, setBajaModalAsset, assetDate, handleDateChange,
    assetMoi, setAssetMoi, assetRate, setAssetRate, mesesDepreciadosPrevios, setMesesDepreciadosPrevios,
    assetStatus, setAssetStatus, assetInpcAdq, setAssetInpcAdq, assetInpcUso, setAssetInpcUso,
    isInpcModalOpen, setIsInpcModalOpen, confirmDepPoliza, setConfirmDepPoliza,
    createAssetMutation, updateAssetMutation, retireAssetMutation, deleteAssetMutation, genDepPolizaMutation
  };
}
