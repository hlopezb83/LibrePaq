import type { SourceData, SourceKind } from '../../../supabase/functions/librecarga/contract';
import type { DocumentFields } from '../../../supabase/functions/librecarga/documentContract';
import type {
  Account,
  BusinessSegment,
  CfdiDocument,
  PolizaType,
  ThirdPartyRecord,
} from '../../shared/types';
import type { AutoPolizaOverrides } from '../../shared/engine/auto-poliza-types';
import type { ClassificationRule } from './clasificacion';

export type { SourceKind };
export type BridgeData = SourceData & DocumentFields & {
  opening?: boolean;
  cancelledOn?: string;
  cutoff?: string;
  existingBalance?: number;
  openingAccount?: string;
};
export type Proposal = {
  id: string;
  company_id: string;
  kind: SourceKind;
  source: string;
  version: number;
  data: BridgeData;
  status: 'pending' | 'blocked' | 'approved' | 'rejected' | 'linked' | 'superseded';
  reason: string | null;
  poliza_id: string | null;
  previous_poliza_id: string | null;
  created_at: string;
  updated_at: string;
};
export type Mapping = {
  company_id: string;
  key: string;
  account_id: string | null;
  segment_id: string | null;
};
export type Link = {
  company_id: string;
  org_id: string;
  rfc: string;
  cutoff: string;
  active: boolean;
  linked_at: string;
  revoked_at: string | null;
};
export type Movement = {
  reclassRule?: Pick<ClassificationRule, 'id' | 'version' | 'targetId'>;
  accountId: string;
  accountCode: string;
  accountName: string;
  cargo: number;
  abono: number;
  concepto: string;
  referencia: string;
  monedaOrigen?: string;
  shipmentId?: string;
  cargoMe?: number | null;
  abonoMe?: number | null;
  tipoCambio?: number | null;
  businessSegmentId?: string | null;
  cfdiUuid?: string | null;
};
export type Posting = {
  foreignSupplierId?: string;
  foreignTaxId?: string;
  foreignCountry?: string;
  reclassRules?: NonNullable<Movement['reclassRule']>[];
  tipo: PolizaType;
  fecha: string;
  ejercicio: number;
  periodo: number;
  concepto: string;
  reviewStatus: 'APROBADA';
  cfdiUuid?: string;
  openingVerified?: boolean;
  openingSourceAmount?: number;
  repUuid?: string;
  supplierBatchId?: string;
  evidenceOnly?: boolean;
};
export type Plan = {
  document?: { uuid: string; amount: number; currency: string };
  poliza: Posting;
  movements: Movement[];
  cfdi: Record<string, unknown> | null;
};
export interface ReviewOptions {
  date: string;
  openingVerified: boolean;
  openingAmount?: number;
  repUuid?: string;
  thirdPartyId?: string;
}
export interface ReviewContext {
  applicationAccounts?: (string | null)[];
  advanceAccount?: string;
  bankNominal?: number;
}
export interface PlanContext extends ReviewContext {
  classificationRules?: readonly ClassificationRule[];
  originalCosts?: { accountId: string; segmentId: string | null; shipmentId?: string }[];
  companyId: string;
  companyRfc: string;
  previousJournalDate?: string;
  accounts: Account[];
  mappings: Mapping[];
  segments: BusinessSegment[];
  documents: CfdiDocument[];
  parties: ThirdPartyRecord[];
  cfdi?: CfdiDocument;
  insertCfdi?: Record<string, unknown>;
  overrides?: AutoPolizaOverrides;
  locked: boolean;
  options: ReviewOptions;
}
export const kindLabel: Record<SourceKind, string> = {
  sale: 'Factura de cliente',
  purchase: 'Factura de proveedor',
  sale_credit: 'Nota de crédito de cliente',
  purchase_credit: 'Nota de crédito de proveedor',
  receipt: 'Cobro',
  payment: 'Pago',
  rep: 'Complemento de pago',
  advance: 'Anticipo a proveedor',
  advance_refund: 'Devolución de anticipo',
  advance_apply: 'Aplicación de anticipo',
  adjustment: 'Ajuste de proveedor',
  transfer: 'Transferencia',
  commission: 'Comisión devengada',
  commission_payment: 'Pago de comisión',
  insurance: 'Prima de seguro',
  accrual_cost: 'Provisión de costo',
  accrual_income: 'Provisión de ingreso',
};
