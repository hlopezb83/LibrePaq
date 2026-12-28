import type { ForeignNoCfdiPayload } from '../shared/cfdi-xml-foreign';
import type { BatchPolizaGroupingMode } from '../shared/engine/auto-poliza-types';
import type { Efos69BStatus, PolizaType, SatBatchVerifyResult } from '../shared/types';

export interface GetCfdisOptions {
  /** Incluye facturas PPD anteriores y sus aplicaciones para el corte fiscal. */
  includePortfolioHistory?: boolean;
  portfolioOnly?: boolean;
  cancelledOnly?: boolean;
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

interface PolizaMovementPayload {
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
  preserveUnlinkedCfdi?: boolean;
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
