import { useEffect, useRef, useState } from 'react';
import { RESICO_PM_DEPRECIATION_RATES, resolveLisrInpcMedioPeriodo } from '../../shared/engine/fixed-assets.engine';
import { getInpcForIsoDate } from '../../shared/sat-inpc-catalog';
import type { FixedAssetCategory, FixedAssetRecord, FixedAssetWithCalculation, VehicleCapType } from '../../shared/types';
import { computeNextSuggestedAssetCode } from './useActivosFijosHelpers';
import type { useDatosActivosFijos } from './useDatosActivosFijos';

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

export function useCapturaActivo(datos: ReturnType<typeof useDatosActivosFijos>) {
  const {
    companyId, year, activePeriod, isResicoPm, rawFixedAssetsData, customInpcEntries
  } = datos;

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
    if (typeof document !== 'undefined') setTimeout(() => document.getElementById('asset-name')?.focus(), 0);
  };

  return {
    editingAssetId, bajaModalAsset, setBajaModalAsset, assetCode, setAssetCode, assetName,
    setAssetName, assetCat, setAssetCat, vehicleCapType, setVehicleCapType, assetDate,
    assetMoi, setAssetMoi, assetRate, setAssetRate, mesesDepreciadosPrevios,
    setMesesDepreciadosPrevios, assetStatus, setAssetStatus, assetInpcAdq, assetInpcUso,
    isInpcModalOpen, setIsInpcModalOpen, confirmDepPoliza, setConfirmDepPoliza,
    setAssetInpcAdq, setAssetInpcUso, resetForm, handleDateChange, startEditAsset
  };
}
