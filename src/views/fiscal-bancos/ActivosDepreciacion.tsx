import { FormField, Input, Select } from '../../components/ui';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { RESICO_PM_DEPRECIATION_RATES } from '../../shared/engine/fixed-assets.engine';
import type { FixedAssetCategory, FixedAssetRecord, VehicleCapType } from '../../shared/types';
import type { ActivosFijosFormProps } from './ActivosFijosForm';

const STANDARD_RATES: Record<FixedAssetCategory, { pct: number; label: string }> = {
  COMPUTO_30: { pct: 30, label: 'Cómputo (30%)' },
  TRANSPORTE_25: { pct: 25, label: 'Transporte (25%)' },
  MOBILIARIO_10: { pct: 10, label: 'Mobiliario (10%)' },
  MAQUINARIA_10: { pct: 10, label: 'Maquinaria (10%)' },
  EDIFICIOS_5: { pct: 5, label: 'Construcciones (5%)' }
};

const ASSET_CATEGORIES: FixedAssetCategory[] = ['COMPUTO_30', 'TRANSPORTE_25', 'MOBILIARIO_10', 'MAQUINARIA_10', 'EDIFICIOS_5'];

type ActivosDepreciacionProps = Pick<ActivosFijosFormProps,
  'isEditing' | 'isWriteLocked' | 'assetCat' | 'setAssetCat' | 'vehicleCapType' |
  'setVehicleCapType' | 'assetRate' | 'setAssetRate' | 'assetMoi' | 'setAssetMoi' |
  'mesesDepreciadosPrevios' | 'setMesesDepreciadosPrevios' | 'assetStatus' |
  'setAssetStatus' | 'assetInpcAdq' | 'setAssetInpcAdq' | 'assetInpcUso' | 'setAssetInpcUso'
> & {
  isResicoPm: boolean;
};

export function ActivosDepreciacion({
  isEditing, isWriteLocked, assetCat, setAssetCat, vehicleCapType, setVehicleCapType,
  assetRate, setAssetRate, assetMoi, setAssetMoi, mesesDepreciadosPrevios,
  setMesesDepreciadosPrevios, assetStatus, setAssetStatus, assetInpcAdq, setAssetInpcAdq,
  assetInpcUso, setAssetInpcUso, isResicoPm
}: ActivosDepreciacionProps) {
  return (
    <>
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
    </>
  );
}
