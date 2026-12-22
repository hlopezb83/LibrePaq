// Contrato JSON v1. Los identificadores son locales a la organización de origen.
export type SourceKind =
  | "sale"
  | "purchase"
  | "sale_credit"
  | "purchase_credit"
  | "receipt"
  | "payment"
  | "rep"
  | "advance"
  | "advance_refund"
  | "advance_apply"
  | "adjustment"
  | "transfer"
  | "commission"
  | "commission_payment"
  | "insurance"
  | "accrual_cost"
  | "accrual_income";
export interface SourceData {
  date: string;
  currency: "MXN" | "USD" | "EUR";
  amount: number;
  rate: number | null;
  reference: string;
  state: "active" | "pending" | "cancelled" | "excluded";
  issue?: string;
  uuid?: string | null;
  xml?: string;
  relatedUuid?: string | null;
  replacesUuid?: string | null;
  cancelledOn?: string;
  // Respaldo capturado antes de una baja bancaria entre períodos.
  priorMovement?: Omit<SourceData, "priorMovement">;
  // Fecha de desvinculación del pago. La fecha de la cartola permanece en date.
  reclassifiedOn?: string;
  // Pago acreditado por el REP emitido, que puede timbrarse en una fecha posterior.
  paymentOn?: string;
  // Sólo si la fuente conserva confirmación fiscal del UUID y la fecha de baja.
  fiscalCancellationConfirmed?: boolean;
  thirdParty?: string | null;
  rfc?: string | null;
  foreign?: boolean;
  // Evidencia operativa informativa. No autoriza pagos ni decisiones fiscales.
  invoiceReview?: { serviceEnd: string; capturedOn: string; documentState: "pending" | "supported"; version: string };
  bankEvidence?: Array<{ line: string; allocation: string; date: string; currency: string; amount: number }>;
  bankId?: string | null;
  // Si el banco liquida en otra divisa, importe real de la cartola y paridad en MXN.
  bankCurrency?: "USD" | "MXN";
  bankAmount?: number;
  bankRate?: number;
  targetBankId?: string | null;
  targetAmount?: number;
  targetCurrency?: string;
  fee?: number;
  fx?: number;
  // Valor de alta del anticipo en MXN por unidad. rate conserva la paridad de aplicación.
  advanceRate?: number;
  // Baja en pesos por diferencia de saldos cuando difiere un centavo del valor nominal.
  advanceMxn?: number;
  openAmount?: number;
  method?: string | null;
  category?: string;
  // En compras extranjeras activas, sha256:<hex> del PDF binario adjunto a POST /v1/events.
  // La propuesta y los acuses nunca contienen los bytes ni el localizador privado del origen.
  support?: string;
  // Provisiones expresadas en la moneda del concepto y ligadas a su soporte.
  originalAmount?: number;
  coveredAmount?: number;
  coveredOn?: string;
  // La comisión nace del cobro. La liquidación identifica los devengos íntegros.
  paymentId?: string;
  commissions?: Array<{ source: string; amount: number }>;
  applications?: Array<
    {
      id: string;
      uuid?: string | null;
      amount: number;
      applied: number;
      appliedMxn?: number | null;
      currency: string;
      rate?: number | null;
    }
  >;
  supplierBatch?: { id: string; applications: NonNullable<SourceData["applications"]> };
  allocations?: Array<
    {
      shipmentId: string;
      reference: string;
      mode: string;
      amount: number;
      category?: string;
      thirdParty?: boolean;
    }
  >;
}
export interface BridgeEvent {
  recoveryId?: string;
  id: string;
  org: string;
  kind: SourceKind;
  source: string;
  version: number;
  data: SourceData;
}
export interface Balance {
  cxc: number | null;
  cxp: number | null;
  banks: number | null;
  revenue: number | null;
  costs: number | null;
}
