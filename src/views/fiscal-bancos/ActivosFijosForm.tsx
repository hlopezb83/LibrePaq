import { Plus, Save, X } from 'lucide-react';
import { AlertBanner, Button, StatusBadge } from '../../components/ui';
import { parseDecimalDraft } from '../../lib/decimal-input';
import type { FixedAssetCategory, FixedAssetRecord, VehicleCapType } from '../../shared/types';
import { ActivosIdentificacion } from './ActivosIdentificacion';
import { ActivosDepreciacion } from './ActivosDepreciacion';

export interface ActivosFijosFormProps {
  isEditing: boolean;
  isWriteLocked: boolean;
  lockTitle: string;
  isPending: boolean;
  assetCode: string;
  setAssetCode: (v: string) => void;
  assetName: string;
  setAssetName: (v: string) => void;
  assetDate: string;
  handleDateChange: (v: string) => void;
  assetCat: FixedAssetCategory;
  setAssetCat: (v: FixedAssetCategory) => void;
  vehicleCapType: VehicleCapType;
  setVehicleCapType: (v: VehicleCapType) => void;
  assetRate: string;
  setAssetRate: (v: string) => void;
  regimenFiscal?: string;
  rfc?: string;
  assetMoi: string;
  setAssetMoi: (v: string) => void;
  mesesDepreciadosPrevios: string;
  setMesesDepreciadosPrevios: (v: string) => void;
  assetStatus: FixedAssetRecord['estatus'];
  setAssetStatus: (v: FixedAssetRecord['estatus']) => void;
  assetInpcAdq: string;
  setAssetInpcAdq: (v: string) => void;
  assetInpcUso: string;
  setAssetInpcUso: (v: string) => void;
  onSubmit: () => void;
  onCancelEdit: () => void;
}

export function ActivosFijosForm({
  isEditing,
  isWriteLocked,
  lockTitle,
  isPending,
  assetCode,
  setAssetCode,
  assetName,
  setAssetName,
  assetDate,
  handleDateChange,
  assetCat,
  setAssetCat,
  vehicleCapType,
  setVehicleCapType,
  assetRate,
  setAssetRate,
  regimenFiscal,
  rfc,
  assetMoi,
  setAssetMoi,
  mesesDepreciadosPrevios,
  setMesesDepreciadosPrevios,
  assetStatus,
  setAssetStatus,
  assetInpcAdq,
  setAssetInpcAdq,
  assetInpcUso,
  setAssetInpcUso,
  onSubmit,
  onCancelEdit
}: ActivosFijosFormProps) {
  const isResicoPm =
    (regimenFiscal ?? '').slice(0, 3) === '626' &&
    (rfc ?? '').trim().length === 12;
  const parsedMoi = parseDecimalDraft(assetMoi);
  const isSubmitDisabled =
    isWriteLocked || !assetCode.trim() || !assetName.trim() || parsedMoi <= 0;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!isSubmitDisabled) onSubmit();
      }}
      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs"
    >
      {isEditing && (
        <AlertBanner
          tone="blue"
          liveMode="status"
          className="sm:col-span-2 lg:col-span-4 py-2! rounded-xl!"
          action={
            <Button type="button" variant="ghost" size="sm" onClick={onCancelEdit} className="text-blue-800 hover:bg-blue-100">
              Cancelar edición
            </Button>
          }
        >
          <span className="inline-flex items-center gap-2 font-semibold">
            <StatusBadge tone="blue">Editando activo</StatusBadge>
            <span className="font-mono font-bold">{assetCode}</span>
            {assetName && <span className="text-slate-700 truncate">— {assetName}</span>}
          </span>
        </AlertBanner>
      )}

      <ActivosIdentificacion
        isWriteLocked={isWriteLocked} assetCode={assetCode} setAssetCode={setAssetCode} assetName={assetName}
        setAssetName={setAssetName} assetDate={assetDate} handleDateChange={handleDateChange}
      />

      <ActivosDepreciacion
        isEditing={isEditing} isWriteLocked={isWriteLocked} assetCat={assetCat} setAssetCat={setAssetCat}
        vehicleCapType={vehicleCapType} setVehicleCapType={setVehicleCapType} assetRate={assetRate}
        setAssetRate={setAssetRate} assetMoi={assetMoi} setAssetMoi={setAssetMoi}
        mesesDepreciadosPrevios={mesesDepreciadosPrevios} setMesesDepreciadosPrevios={setMesesDepreciadosPrevios}
        assetStatus={assetStatus} setAssetStatus={setAssetStatus} assetInpcAdq={assetInpcAdq}
        setAssetInpcAdq={setAssetInpcAdq} assetInpcUso={assetInpcUso} setAssetInpcUso={setAssetInpcUso}
        isResicoPm={isResicoPm}
      />

      <div className={`flex flex-wrap items-end gap-2 ${isEditing ? 'lg:col-span-3' : 'lg:col-span-4'}`}>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={isPending}
          disabled={isSubmitDisabled}
          title={
            isWriteLocked
              ? lockTitle
              : !assetCode.trim() || !assetName.trim()
                ? 'Captura código y descripción del bien'
                : parsedMoi <= 0
                  ? 'El MOI debe ser mayor a $0.00'
                  : undefined
          }
          leftIcon={
            isEditing
              ? <Save className="w-3.5 h-3.5" aria-hidden="true" />
              : <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          }
        >
          {isEditing ? 'Guardar Cambios' : 'Agregar Activo'}
        </Button>
        {isEditing && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onCancelEdit}
            leftIcon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Cancelar Edición
          </Button>
        )}
      </div>

      {isResicoPm && (
        <AlertBanner
          tone="info"
          liveMode="none"
          title="RESICO PM Art. 209 LISR:"
          className="sm:col-span-2 lg:col-span-4 py-2! rounded-xl!"
        >
          Tasas aceleradas aplicables mientras el monto total de inversiones del ejercicio no exceda $3,000,000.00 MXN (Maquinaria 10%–25% según giro).
        </AlertBanner>
      )}

      {assetCat === 'TRANSPORTE_25' && (
        <AlertBanner
          tone="warning"
          liveMode="none"
          title="Art. 36 Fracc. II LISR:"
          className="sm:col-span-2 lg:col-span-4 py-2! rounded-xl!"
        >
          Automóviles utilitarios deducibles hasta un MOI de $175,000 MXN ($250,000 MXN en vehículos eléctricos o híbridos).
        </AlertBanner>
      )}
    </form>
  );
}
