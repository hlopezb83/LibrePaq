import type { BajaIvaRatePct } from '../engine/fixed-assets.engine';
import type { VehicleCapType } from './fiscal-annual.types';

export type FixedAssetCategory =
  | 'COMPUTO_30'
  | 'TRANSPORTE_25'
  | 'MOBILIARIO_10'
  | 'MAQUINARIA_10'
  | 'EDIFICIOS_5';

export interface FixedAssetRecord {
  id: string;
  companyId: string;
  codigo: string;
  nombre: string;
  categoria: FixedAssetCategory;
  fechaAdquisicion: string;
  cfdiUuid: string | null;
  montoOriginalInversion: number;
  tasaAnualPct: number;
  mesesDepreciadosPrevios: number;
  inpcAdquisicion: number;
  inpcMedioPeriodo: number;
  cuentaActivoCode: string;
  cuentaDepAcumCode: string;
  cuentaGastoDepCode: string;
  estatus: 'ACTIVO' | 'BAJA' | 'TOTALMENTE_DEPRECIADO';
  fechaBaja?: string | null;
  precioVenta?: number | null;
  bajaPolizaId?: string | null;
  vehicleCapType?: VehicleCapType | null;
  createdAt: string;
}

export type FixedAsset = FixedAssetRecord;

export interface FixedAssetWithCalculation extends FixedAssetRecord {
  depreciacionMensualContable: number;
  depreciacionAcumuladaTotal: number;
  valorNetoEnLibros: number;
  factorActualizacionInpc: number;
  depreciacionMensualFiscalActualizada: number;
}

export interface FixedAssetsResponse {
  assets: FixedAssetWithCalculation[];
  totals: {
    totalMoi: number;
    totalDepreciacionMensualContable: number;
    totalDepreciacionMensualFiscal: number;
    totalDepreciacionAcumulada: number;
    totalValorNetoEnLibros: number;
  };
}

export type CreateFixedAssetInput = {
  companyId: string;
  codigo: string;
  nombre: string;
  categoria: FixedAssetCategory;
  fechaAdquisicion: string;
  cfdiUuid?: string | null;
  montoOriginalInversion: number;
  tasaAnualPct: number;
  mesesDepreciadosPrevios?: number;
  inpcAdquisicion?: number;
  inpcMedioPeriodo?: number;
  cuentaActivoCode?: string;
  cuentaDepAcumCode?: string;
  cuentaGastoDepCode?: string;
  vehicleCapType?: VehicleCapType | null;
};

export type UpdateFixedAssetPayload = {
  codigo?: string;
  nombre?: string;
  categoria?: FixedAssetCategory;
  fechaAdquisicion?: string;
  montoOriginalInversion?: number;
  tasaAnualPct?: number;
  mesesDepreciadosPrevios?: number;
  inpcAdquisicion?: number;
  inpcMedioPeriodo?: number;
  estatus?: FixedAssetRecord['estatus'];
  vehicleCapType?: VehicleCapType | null;
};

export type FixedAssetChanges = UpdateFixedAssetPayload & Pick<FixedAssetRecord, 'fechaBaja' | 'precioVenta' | 'bajaPolizaId'>;

export type RetireFixedAssetInput = {
  fechaBaja: string;
  precioVenta: number;
  generatePoliza?: boolean;
  cuentaCobroCode?: string;
  ivaRatePct?: BajaIvaRatePct;
};
