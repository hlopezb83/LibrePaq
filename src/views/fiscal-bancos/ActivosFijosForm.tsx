import { Plus, Save, X } from 'lucide-react';
import { AlertBanner, Button, FormField, Input, Select, StatusBadge } from '../../components/ui';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { RESICO_PM_DEPRECIATION_RATES } from '../../shared/engine/fixed-assets.engine';
import type { FixedAssetCategory, FixedAssetRecord, VehicleCapType } from '../../shared/types';

const STANDARD_RATES: Record<FixedAssetCategory, { pct: number; label: string }> = {
  COMPUTO_30: { pct: 30, label: 'Cómputo (30%)' },
  TRANSPORTE_25: { pct: 25, label: 'Transporte (25%)' },
  MOBILIARIO_10: { pct: 10, label: 'Mobiliario (10%)' },
  MAQUINARIA_10: { pct: 10, label: 'Maquinaria (10%)' },
  EDIFICIOS_5: { pct: 5, label: 'Construcciones (5%)' }
};

const ASSET_CATEGORIES: FixedAssetCategory[] = ['COMPUTO_30', 'TRANSPORTE_25', 'MOBILIARIO_10', 'MAQUINARIA_10', 'EDIFICIOS_5'];

interface ActivosFijosFormProps {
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

      <FormField label="Código" htmlFor="asset-code" required>
        <Input
          id="asset-code"
          name="assetCode"
          size="sm"
          type="text"
          autoComplete="off"
          spellCheck={false}
          required
          disabled={isWriteLocked}
          value={assetCode}
          onChange={(e) => setAssetCode(e.target.value)}
          className="font-mono"
        />
      </FormField>

      <FormField label="Descripción del Bien" htmlFor="asset-name" required>
        <Input
          id="asset-name"
          size="sm"
          type="text"
          required
          disabled={isWriteLocked}
          value={assetName}
          onChange={(e) => setAssetName(e.target.value)}
          placeholder="Ej. Laptop Dell Latitude / Utilitario"
        />
      </FormField>

      <FormField label="Fecha Adquisición" htmlFor="asset-date" required>
        <Input
          id="asset-date"
          size="sm"
          type="date"
          required
          disabled={isWriteLocked}
          value={assetDate}
          onChange={(e) => handleDateChange(e.target.value)}
          className="font-mono"
        />
      </FormField>

      <FormField label={isResicoPm ? 'Categoría / Tasa Art. 209 LISR' : 'Categoría / Tasa LISR'} htmlFor="asset-category">
        <Select
          id="asset-category"
          size="sm"
          disabled={isWriteLocked}
          value={assetCat}
          onChange={(e) => {
            const cat = e.target.value as FixedAssetCategory;
            setAssetCat(cat);
            setAssetRate(String(isResicoPm ? RESICO_PM_DEPRECIATION_RATES[cat].defaultPct : STANDARD_RATES[cat].pct));
          }}
        >
          {ASSET_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {isResicoPm ? RESICO_PM_DEPRECIATION_RATES[cat].label : STANDARD_RATES[cat].label}
            </option>
          ))}
        </Select>
      </FormField>

      {isResicoPm && (
        <FormField label="Tasa Anual (% Art. 209)" htmlFor="asset-rate">
          <Input
            id="asset-rate"
            size="sm"
            type="text"
            inputMode="decimal"
            disabled={isWriteLocked}
            value={assetRate}
            onChange={(e) => setAssetRate(sanitizeDecimalInput(e.target.value, 4))}
            onBlur={() => setAssetRate(String(Math.min(100, parseDecimalDraft(assetRate, 4))))}
            className="font-mono tabular-nums text-right"
          />
        </FormField>
      )}

      <FormField label="MOI ($)" htmlFor="asset-moi" required>
        <Input
          id="asset-moi"
          size="sm"
          type="text"
          inputMode="decimal"
          required
          disabled={isWriteLocked}
          placeholder="0.00"
          value={assetMoi}
          onChange={(e) => setAssetMoi(sanitizeDecimalInput(e.target.value))}
          onBlur={() => { if (assetMoi.trim()) setAssetMoi(String(parseDecimalDraft(assetMoi))); }}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="Meses Dep. Previos (Migración)" htmlFor="asset-meses-prev">
        <Input
          id="asset-meses-prev"
          size="sm"
          type="text"
          inputMode="numeric"
          disabled={isWriteLocked}
          title="Meses ya depreciados previamente (ej. migración desde CONTPAQi)"
          value={mesesDepreciadosPrevios}
          onChange={(e) => setMesesDepreciadosPrevios(sanitizeDecimalInput(e.target.value, 0))}
          onBlur={() => setMesesDepreciadosPrevios(String(Math.floor(parseDecimalDraft(mesesDepreciadosPrevios, 0))))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="INPC Adquisición (INEGI DOF)" htmlFor="asset-inpc-adq">
        <Input
          id="asset-inpc-adq"
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isWriteLocked}
          value={assetInpcAdq}
          onChange={(e) => setAssetInpcAdq(sanitizeDecimalInput(e.target.value, 4))}
          onBlur={() => setAssetInpcAdq(String(parseDecimalDraft(assetInpcAdq, 4)))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="INPC Medio Periodo (INEGI DOF)" htmlFor="asset-inpc-mid">
        <Input
          id="asset-inpc-mid"
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isWriteLocked}
          value={assetInpcUso}
          onChange={(e) => setAssetInpcUso(sanitizeDecimalInput(e.target.value, 4))}
          onBlur={() => setAssetInpcUso(String(parseDecimalDraft(assetInpcUso, 4)))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      {assetCat === 'TRANSPORTE_25' && (
        <FormField label="Tope Vehicular Art. 36 LISR" htmlFor="asset-vehicle-cap" className="lg:col-span-2">
          <Select
            id="asset-vehicle-cap"
            size="sm"
            disabled={isWriteLocked}
            value={vehicleCapType}
            onChange={(e) => setVehicleCapType(e.target.value as VehicleCapType)}
          >
            <option value="AUTO_COMBUSTION">Automóvil Combustión (Tope $175,000 MXN)</option>
            <option value="AUTO_ELECTRICO">Automóvil Eléctrico / Híbrido (Tope $250,000 MXN)</option>
            <option value="CARGA_EXENTO">Camión / Carga / Reparto (Sin Tope)</option>
          </Select>
        </FormField>
      )}

      {isEditing && (
        <FormField label="Estatus del Bien" htmlFor="asset-status">
          <Select
            id="asset-status"
            size="sm"
            disabled={isWriteLocked}
            value={assetStatus}
            onChange={(e) => setAssetStatus(e.target.value as FixedAssetRecord['estatus'])}
          >
            <option value="ACTIVO">Activo</option>
            <option value="BAJA">Baja</option>
            <option value="TOTALMENTE_DEPRECIADO">Totalmente Depreciado</option>
          </Select>
        </FormField>
      )}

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
