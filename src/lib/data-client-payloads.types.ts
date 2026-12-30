import type { UpdateFixedAssetPayload } from '../shared/types/period-assets.types';
import type { SatDownloadRequestRecord, CfdiDocument } from '../shared/types';
import type { CloseYearPolizaOptions } from './close-year-args';
import type { DeliverableBrandingConfig } from './deliverable-branding';
import type { DespachoClientHealthRow } from './despacho-monitor.types';
import type { DofRateLookupResult } from './dof-rates';
export {
  type GetCfdisOptions,
  type Cloud69BMatch,
  type SatBatchVerifyResultWithErrors,
  type CreatePolizaPayload,
  type UpdatePolizaPayload,
  type UploadCfdiPayload,
  type AutoPolizaOptionsPayload
} from './data-client-documentos.types';

export type { CloseYearPolizaOptions, DeliverableBrandingConfig, DespachoClientHealthRow, DofRateLookupResult };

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

export type { UpdateFixedAssetPayload };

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

export type UpdateAccountPayload = {
  name: string;
  satGroupCode: string;
  type: string;
  nature: string;
  currency?: 'MXN' | 'USD';
  initialBalance: number;
};

export type CreateAccountPayload = UpdateAccountPayload & {
  companyId: string;
  code: string;
  parentCode: string | null;
  level: number;
  isAffectable: boolean;
};

export type SaveBrandingOptions = {
  isReadOnly?: boolean;
  organizationId?: string | null;
  saveAtOrgLevel?: boolean;
  year?: number;
  period?: number;
};
