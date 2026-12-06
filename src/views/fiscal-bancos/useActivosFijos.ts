import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { parseDecimalDraft } from '../../lib/decimal-input';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { isSupabaseConfigured } from '../../lib/clients/cloud-session.client';
import { getReadOnlyWriteErrorMessage, isReadOnlyWriteBlocked } from '../../lib/support-impersonation';
import {
  evaluateResicoPmInvestmentCap,
  hasExistingDepreciationPoliza,
  RESICO_PM_DEPRECIATION_RATES,
  resolveLisrInpcMedioPeriodo,
  type BajaIvaRatePct
} from '../../shared/engine/fixed-assets.engine';
import { getInpcForIsoDate } from '../../shared/sat-inpc-catalog';
import type {
  AccountWithBalance,
  FixedAssetCategory,
  FixedAssetRecord,
  FixedAssetWithCalculation,
  VehicleCapType
} from '../../shared/types';
import { resolveFixedAssetDefaultAccounts } from './activosFijosHelpers';
import { adjustLocalAssetsWithInpc, computeNextSuggestedAssetCode } from './useActivosFijosHelpers';

interface UseActivosFijosParams {
  companyId: string;
  year: number;
  period?: number;
  accounts: AccountWithBalance[];
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
}

const STANDARD_SAT_DEP_RATES: Record<FixedAssetCategory, number> = {
  COMPUTO_30: 30,
  TRANSPORTE_25: 25,
  MOBILIARIO_10: 10,
  MAQUINARIA_10: 10,
  EDIFICIOS_5: 5
};

export function getEffectiveSatDepRate(category: FixedAssetCategory, isResicoPm: boolean): number {
  return isResicoPm ? RESICO_PM_DEPRECIATION_RATES[category].defaultPct : STANDARD_SAT_DEP_RATES[category];
}

function sanitizeFinitePositive(val: number, fallback = 0): number {
  return Number.isFinite(val) && val >= 0 ? val : fallback;
}

export function useActivosFijos({
  companyId,
  year,
  period,
  accounts,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  onFeedback
}: UseActivosFijosParams) {
  const { activeCompany } = useCompany();
  const activePeriod = period ?? activeCompany?.currentPeriod ?? 10;
  const isResicoPm =
    (activeCompany?.regimenFiscal ?? '').slice(0, 3) === '626' &&
    (activeCompany?.rfc ?? '').trim().length === 12;
  const isWriteLocked = isPeriodLocked || isReadOnlyClient;
  const lockMsg = isReadOnlyClient
    ? 'Modo solo lectura: no es posible modificar activos fijos.'
    : 'Periodo bloqueado ante el SAT. No es posible modificar activos fijos.';
  const assertWritable = () => {
    if (isReadOnlyWriteBlocked()) throw new Error(getReadOnlyWriteErrorMessage());
    if (isWriteLocked) throw new Error(lockMsg);
  };
  const queryClient = useQueryClient();
  const affectableAccounts = accounts.filter((a) => a.isAffectable);

  const {
    data: rawFixedAssetsData,
    isLoading: loadingAssets,
    isError: isErrorAssets,
    error: errorAssets,
    refetch: refetchAssets
  } = useQuery({
    queryKey: ['fixed-assets', companyId, year, activePeriod],
    queryFn: () => apiClient.getFixedAssets(companyId, year, activePeriod),
    enabled: Boolean(companyId)
  });

  const { data: periodPolizas = [] } = useQuery({
    queryKey: ['polizas', companyId, year, activePeriod],
    queryFn: () => apiClient.getPolizas(companyId, year, activePeriod),
    enabled: Boolean(companyId)
  });

  const { data: customInpcEntries = [] } = useQuery({
    queryKey: ['custom-inpc', companyId],
    queryFn: () => apiClient.listCustomInpcEntries(companyId),
    enabled: Boolean(companyId)
  });

  const hasDepPolizaThisPeriod = hasExistingDepreciationPoliza(periodPolizas);
  const usingCloud =
    typeof window !== 'undefined' &&
    isSupabaseConfigured &&
    (window.location.hostname !== 'localhost' || window.location.search.includes('cloud=true'));

  const fixedAssetsData =
    rawFixedAssetsData && hasDepPolizaThisPeriod && !usingCloud
      ? adjustLocalAssetsWithInpc(rawFixedAssetsData, periodPolizas, year, activePeriod, customInpcEntries)
      : rawFixedAssetsData;

  const resicoCapResult =
    isResicoPm && fixedAssetsData
      ? evaluateResicoPmInvestmentCap(fixedAssetsData.assets, year)
      : null;

  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [bajaModalAsset, setBajaModalAsset] = useState<FixedAssetWithCalculation | null>(null);
  const nextSuggestedCode = computeNextSuggestedAssetCode(rawFixedAssetsData);

  const [assetCode, setAssetCode] = useState('AF-001');
  const [assetName, setAssetName] = useState('');
  const [assetCat, setAssetCat] = useState<FixedAssetCategory>('COMPUTO_30');
  const [vehicleCapType, setVehicleCapType] = useState<VehicleCapType>('AUTO_COMBUSTION');
  const [assetDate, setAssetDate] = useState(`${year}-01-15`);
  const [assetMoi, setAssetMoi] = useState<string>('');
  const [assetRate, setAssetRate] = useState<string>('30');
  const [mesesDepreciadosPrevios, setMesesDepreciadosPrevios] = useState<string>('0');
  const [assetStatus, setAssetStatus] = useState<FixedAssetRecord['estatus']>('ACTIVO');
  const [assetInpcAdq, setAssetInpcAdqState] = useState<string>(() =>
    String(getInpcForIsoDate(`${year}-01-15`, customInpcEntries))
  );
  const [assetInpcUso, setAssetInpcUsoState] = useState<string>(() =>
    String(resolveLisrInpcMedioPeriodo(`${year}-01-15`, year, customInpcEntries))
  );
  const [isInpcModalOpen, setIsInpcModalOpen] = useState(false);
  const [confirmDepPoliza, setConfirmDepPoliza] = useState(false);
  const manualInpcTouchedRef = useRef(false);

  const setAssetInpcAdq = (val: string) => {
    manualInpcTouchedRef.current = true;
    setAssetInpcAdqState(val);
  };
  const setAssetInpcUso = (val: string) => {
    manualInpcTouchedRef.current = true;
    setAssetInpcUsoState(val);
  };

  const resetForm = () => {
    const nextDate = `${year}-01-15`;
    manualInpcTouchedRef.current = false;
    setEditingAssetId(null);
    setAssetCode(rawFixedAssetsData ? nextSuggestedCode : '');
    setAssetName('');
    setAssetCat('COMPUTO_30');
    setVehicleCapType('AUTO_COMBUSTION');
    setAssetDate(nextDate);
    setAssetMoi('');
    setAssetRate(String(getEffectiveSatDepRate('COMPUTO_30', isResicoPm)));
    setMesesDepreciadosPrevios('0');
    setAssetStatus('ACTIVO');
    setAssetInpcAdqState(String(getInpcForIsoDate(nextDate, customInpcEntries)));
    setAssetInpcUsoState(String(resolveLisrInpcMedioPeriodo(nextDate, year, customInpcEntries)));
  };

  useEffect(() => {
    if (!editingAssetId && !assetName && rawFixedAssetsData) {
      setAssetCode(nextSuggestedCode);
    }
  }, [nextSuggestedCode, editingAssetId, assetName, rawFixedAssetsData]);

  useEffect(() => {
    setBajaModalAsset(null);
    setIsInpcModalOpen(false);
    setConfirmDepPoliza(false);
    resetForm();
  }, [companyId, year, activePeriod]);

  useEffect(() => {
    if (editingAssetId || manualInpcTouchedRef.current) return;
    setAssetInpcAdqState(String(getInpcForIsoDate(assetDate, customInpcEntries)));
    setAssetInpcUsoState(String(resolveLisrInpcMedioPeriodo(assetDate, year, customInpcEntries)));
  }, [customInpcEntries, assetDate, year, editingAssetId]);

  const handleDateChange = (val: string) => {
    manualInpcTouchedRef.current = false;
    setAssetDate(val);
    setAssetInpcAdqState(String(getInpcForIsoDate(val, customInpcEntries)));
    setAssetInpcUsoState(String(resolveLisrInpcMedioPeriodo(val, year, customInpcEntries)));
  };

  const startEditAsset = (asset: FixedAssetWithCalculation) => {
    manualInpcTouchedRef.current = true;
    setEditingAssetId(asset.id);
    setAssetCode(asset.codigo);
    setAssetName(asset.nombre);
    setAssetCat(asset.categoria);
    setVehicleCapType((asset.vehicleCapType as VehicleCapType) || 'AUTO_COMBUSTION');
    setAssetDate(asset.fechaAdquisicion);
    setAssetMoi(String(asset.montoOriginalInversion));
    setAssetRate(String(asset.tasaAnualPct));
    setMesesDepreciadosPrevios(String(asset.mesesDepreciadosPrevios));
    setAssetStatus(asset.estatus);
    setAssetInpcAdqState(String(asset.inpcAdquisicion));
    setAssetInpcUsoState(String(asset.inpcMedioPeriodo));
    setTimeout(() => document.getElementById('asset-name')?.focus(), 0);
  };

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
      return (apiClient.createFixedAsset as (p: Record<string, unknown>) => ReturnType<typeof apiClient.createFixedAsset>)({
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
      onFeedback('Activo fijo registrado con INPC oficial y meses depreciados previos.');
    },
    onError: (err: Error) => onFeedback(toFriendlyErrorMessage(err, 'No se pudo registrar el activo fijo.'), 'error')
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
      return (apiClient.updateFixedAsset as (id: string, p: Record<string, unknown>, y?: number, m?: number) => ReturnType<typeof apiClient.updateFixedAsset>)(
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
      onFeedback('Activo fijo actualizado correctamente.');
    },
    onError: (err: Error) => onFeedback(toFriendlyErrorMessage(err, 'No se pudo actualizar el activo fijo.'), 'error')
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
      onFeedback('Baja / enajenación de activo fijo registrada correctamente.');
    },
    onError: (err: Error) => onFeedback(toFriendlyErrorMessage(err, 'No se pudo dar de baja el activo fijo.'), 'error')
  });

  const deleteAssetMutation = useMutation({
    mutationFn: (id: string) => {
      assertWritable();
      return apiClient.deleteFixedAsset(id);
    },
    onSuccess: () => {
      invalidateAssetSideEffects(['fixed-assets', 'annual-tax', 'fiscal-workpaper']);
      onFeedback('Activo fijo eliminado del catálogo.');
    },
    onError: (err: Error) => onFeedback(toFriendlyErrorMessage(err, 'No se pudo eliminar el activo fijo.'), 'error')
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
      onFeedback('¡Póliza mensual de Depreciación Contable generada y meses depreciados actualizados (+1)!');
    },
    onError: (err: Error) => onFeedback(toFriendlyErrorMessage(err, 'No se pudo generar la póliza de depreciación.'), 'error')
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
