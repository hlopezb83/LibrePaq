import type { ForeignNoCfdiPayload } from '../shared/cfdi-xml-foreign';
import type { BatchPolizaGroupingMode } from '../shared/engine/auto-poliza-types';
import type {
  CustomInpcEntry,
  Efos69BStatus,
  FixedAssetCategory,
  FixedAssetRecord,
  PolizaType,
  SatBatchVerifyResult,
  SatDownloadRequestRecord,
  CfdiDocument,
  VehicleCapType
} from '../shared/types';
import type { CloseYearPolizaOptions } from './close-year-args';
import type { DeliverableBrandingConfig } from './deliverable-branding';
import type { DespachoClientHealthRow } from './despacho-monitor.types';
import type { DofRateLookupResult } from './dof-rates';

export type { CloseYearPolizaOptions, DeliverableBrandingConfig, DespachoClientHealthRow, DofRateLookupResult };
export type { CustomInpcEntry };

export interface GetCfdisOptions {
  ejercicio?: number;
  periodo?: number;
  includeXml?: boolean;
}

export interface Cloud69BMatch {
  rfc: string;
  nombre: string | null;
  situacion: string;
  estatus69b: Efos69BStatus;
  fechaOficio: string | null;
  publicacionDof: string | null;
}

export interface SatBatchVerifyResultWithErrors extends SatBatchVerifyResult {
  periodLockedCount?: number;
  failedCount?: number;
  errors?: Array<{ cfdiId: string; uuid: string; error: string }>;
}

export interface PayrollPeriodSettingsRecord {
  companyId: string;
  ejercicio: number;
  periodo: number;
  stateCode: string;
  isnRate: number;
  imssPatronal: number;
  rcv: number;
  infonavit: number;
}

export interface CreateCompanyPayload {
  name: string;
  rfc: string;
  regimenFiscal: string;
  codigoPostal: string;
  currentYear?: number;
  currentPeriod?: number;
  catalogPreset?: 'SAT_STANDARD' | 'RESICO_SIMPLIFIED' | 'CUSTOM';
  replaceBaseCatalog?: boolean;
  initialBankName?: string;
  initialBankAccount?: string;
  initialBankBalance?: number;
  createOpeningEntry?: boolean;
  fielCerBase64?: string;
  fielKeyBase64?: string;
  fielPassword?: string;
  organizationId?: string | null;
}

export interface BatchImportAccountRowPayload {
  id?: string;
  code: string;
  name: string;
  parentCode?: string | null;
  type?: string;
  nature?: string;
  level?: number;
  satGroupCode?: string;
  isAffectable?: boolean;
  currency?: 'MXN' | 'USD';
  initialBalance?: number;
}

export interface PolizaMovementPayload {
  accountId: string;
  accountCode?: string;
  accountName?: string;
  referencia?: string;
  concepto?: string;
  cargo: number;
  abono: number;
  cargoMe?: number | null;
  abonoMe?: number | null;
  tipoCambio?: number | null;
  cfdiUuid?: string | null;
  businessSegmentId?: string | null;
}

export interface CreatePolizaPayload {
  id?: string;
  companyId: string;
  tipo: PolizaType;
  fecha: string;
  concepto: string;
  cfdiUuid?: string | null;
  cfdiUuids?: string[];
  origin?: 'MANUAL' | 'ADD_AUTO' | 'CIERRE_ANUAL';
  ejercicio?: number;
  periodo?: number;
  reversedPolizaId?: string | null;
  systemJobKey?: string | null;
  reviewStatus?: 'BORRADOR' | 'REVISADA' | 'APROBADA';
  movements: PolizaMovementPayload[];
}

export interface UpdatePolizaPayload {
  tipo: PolizaType;
  fecha: string;
  periodo?: number | null;
  ejercicio?: number;
  concepto: string;
  cfdiUuid?: string | null;
  cfdiUuids?: string[];
  origin?: 'MANUAL' | 'ADD_AUTO' | 'CIERRE_ANUAL';
  reversedPolizaId?: string | null;
  systemJobKey?: string | null;
  actorRole?: string | null;
  movements: PolizaMovementPayload[];
}

export type UploadCfdiPayload =
  | {
      companyId: string;
      xmlRaw?: string;
      tipoComprobante?: 'I' | 'E' | 'P' | 'N';
      direction?: 'EMITIDO' | 'RECIBIDO';
      counterpartyRfc?: string;
      counterpartyName?: string;
      conceptoPrincipal?: string;
      subtotal?: number;
      isrRetenido?: number;
      ivaRetenido?: number;
      metodoPago?: 'PUE' | 'PPD';
      uuidRelacionado?: string | null;
      fecha?: string;
      isForeignNoCfdi?: false;
    }
  | ForeignNoCfdiPayload;

export interface AutoPolizaOptionsPayload {
  operationAccountCode?: string;
  counterAccountCode?: string;
  deductiblePct?: number;
  allowEfos69B?: boolean;
  allowOverAppliedCredit?: boolean;
  groupingMode?: BatchPolizaGroupingMode;
  businessSegmentId?: string | null;
}

export interface UpdateFixedAssetPayload {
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
}

export interface ImportBankPdfLineInput {
  fecha: string;
  referencia: string;
  descripcion: string;
  cargoBanco?: number;
  abonoBanco?: number;
  cargo?: number;
  abono?: number;
}

export interface BankNmApplyItem {
  bankLineIds: string[];
  movementIds: string[];
}

export interface ExecuteSatSoapDownloadPayload {
  companyId: string;
  tipoSolicitud: 'EMITIDOS' | 'RECIBIDOS' | 'AMBOS';
  fechaInicial: string;
  fechaFinal: string;
  modoEjecucion?: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  isDemoCompany?: boolean;
}

export interface ExecuteSatSoapDownloadResult {
  requestRecord: SatDownloadRequestRecord;
  requestRecords?: SatDownloadRequestRecord[];
  partialErrors?: Array<{ tipoSolicitud: string; error: string }>;
  downloadedCfdis: CfdiDocument[];
}

export interface UpdateUserProfileWorkspacePayload {
  userId: string;
  workspaceId: string;
  workspaceName: string;
  acquisitionSource?: string;
  gclid?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
}
