export type AccountType =
  | 'ACTIVO'
  | 'PASIVO'
  | 'CAPITAL'
  | 'INGRESOS'
  | 'COSTOS'
  | 'GASTOS'
  | 'ORDEN';

export type AccountNature = 'DEUDORA' | 'ACREEDORA';

export type PolizaType = 'INGRESO' | 'EGRESO' | 'DIARIO' | 'ORDEN';

export interface Company {
  id: string;
  libreCargaEnabled?: boolean;
  name: string;
  rfc: string;
  regimenFiscal: string;
  codigoPostal: string;
  maskFormat: string;
  currentYear: number;
  currentPeriod: number;
  createdAt: string;
  userId?: string | null;
  organizationId?: string | null;
}

export interface Account {
  id: string;
  companyId: string;
  code: string;
  name: string;
  parentCode: string | null;
  type: AccountType;
  nature: AccountNature;
  level: number;
  isAffectable: boolean;
  satGroupCode: string;
  currency: 'MXN' | 'USD';
  initialBalance: number;
}

export interface AccountWithBalance extends Account {
  initialBalanceComputed: number;
  periodCharges: number;
  periodCredits: number;
  finalBalance: number;
}

export interface PolizaMovement {
  id: string;
  polizaId: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
  cargoMe?: number | null;
  abonoMe?: number | null;
  tipoCambio?: number | null;
  cfdiUuid: string | null;
  rfcContraparte?: string | null;
  cfdiTotal?: number | null;
  cfdiMoneda?: string | null;
  cfdiTipoCambio?: number | null;
  paymentMethodSat?: string | null;
  bankCodeOri?: string | null;
  accountOri?: string | null;
  bankCodeDest?: string | null;
  accountDest?: string | null;
  beneficiaryName?: string | null;
  beneficiaryRfc?: string | null;
  chequeNum?: string | null;
  businessSegmentId?: string | null;
}

export type PolizaReviewStatus = 'BORRADOR' | 'REVISADA' | 'APROBADA';
export interface Poliza {
  id: string; companyId: string; tipo: PolizaType; folio: number; fecha: string;
  ejercicio: number; periodo: number; concepto: string; cfdiUuid: string | null; cfdiUuids?: string[];
  origin: 'MANUAL' | 'ADD_AUTO' | 'CIERRE_ANUAL';
  reversedPolizaId?: string | null; systemJobKey?: string | null;
  reviewStatus?: PolizaReviewStatus; reviewedBy?: string | null; reviewedAt?: string | null;
  approvedBy?: string | null; approvedAt?: string | null;
  totalCargos: number; totalAbonos: number; isBalanced: boolean; createdAt: string; movements: PolizaMovement[];
}
export type CfdiTipo = 'I' | 'E' | 'P' | 'N' | 'T';
export type CfdiExportacion = '01' | '02' | '03' | '04';
export interface CfdiInformacionGlobal {
  periodicidad: string;
  meses: string;
  anio: string;
}
export interface CfdiCartaPorte {
  version: string;
  idCcp: string;
  idCcpValid: boolean;
  transpInternac: string;
  totalDistRec?: number;
  hasUbicacionesOrigenDestino?: boolean;
  hasMercancias?: boolean;
  isComplete?: boolean;
}

export interface CfdiTaxBreakdown {
  base16: number;
  iva16: number;
  base8: number;
  iva8: number;
  base0: number;
  baseExento: number;
  baseNoObjeto?: number;
  ieps: number;
  objetoImp?: string;
  /** REP sin impuestos explícitos: base0 fabricada = monto pagado; la DIOT hereda la tasa del PPD original. */
  isSyntheticFallback?: boolean;
}

export interface CfdiRelatedDoc {
  idDocumento: string;
  numParcialidad: number;
  impSaldoAnt: number;
  impPagado: number;
  impSaldoInsoluto: number;
  fechaPago?: string | null;
  monedaDr?: string;
  equivalenciaDr?: number;
  equivalenciaDrInvalida?: boolean;
  saldoInsolutoInconsistente?: boolean;
  pagoMoneda?: string;
  pagoTipoCambio?: number;
}

export interface CfdiRelatedDocMeta {
  tipoCambio?: number;
  moneda?: string;
  conceptoPrincipal?: string;
  claveProdServ?: string;
  regimenEmisor?: string;
  emisorNombre?: string;
  usoCfdi?: string;
  subtotalMxn?: number;
  ivaTrasladadoMxn?: number;
  totalMxn?: number;
  isrRetenidoMxn?: number;
  ivaRetenidoMxn?: number;
  deductiblePct?: number;
}

export interface CfdiDocument {
  id: string;
  companyId: string;
  uuid: string;
  fecha: string;
  fechaPago?: string | null;
  tipoComprobante: CfdiTipo;
  direction: 'EMITIDO' | 'RECIBIDO';
  serie: string;
  folio: string;
  emisorRfc: string;
  emisorNombre: string;
  receptorRfc: string;
  receptorNombre: string;
  conceptoPrincipal: string;
  claveProdServ: string;
  moneda: string;
  tipoCambio: number;
  tipoCambioInvalido?: boolean;
  subtotal: number;
  descuento: number;
  ivaTrasladado: number;
  isrRetenido: number;
  ivaRetenido: number;
  total: number;
  metodoPago: 'PUE' | 'PPD';
  formaPago: string;
  usoCfdi: string;
  uuidRelacionado?: string | null;
  statusSat: 'VIGENTE' | 'CANCELADO';
  validacionEfos?: string | null;
  esCancelable?: string | null;
  estatusCancelacion?: string | null;
  polizaId: string | null;
  polizaFolio?: string | null;
  deductiblePct?: number;
  art5IvaClassification?: 'GRAVADO' | 'EXENTO' | 'MIXTO';
  isForeignNoCfdi?: boolean;
  /** Reversión contable sin cambio en la situación fiscal del documento. */
  libreCargaReversed?: boolean;
  xmlRaw: string;
  taxBreakdown?: CfdiTaxBreakdown | null;
  relatedDocs?: CfdiRelatedDoc[] | null;
  exportacion?: CfdiExportacion;
  informacionGlobal?: CfdiInformacionGlobal | null;
  cartaPorte?: CfdiCartaPorte | null;
  createdAt?: string;
}

export interface DashboardSummary {
  company: Company;
  kpis: {
    ingresosPeriodo: number;
    egresosPeriodo: number;
    utilidadNeta: number;
    efectivoBancos: number;
    cuentasPorCobrar: number;
    cuentasPorPagar: number;
    totalPasivo?: number;
    ivaPorPagarNeto: number;
    totalPolizasPeriodo: number;
    cfdisPendientesContabilizar: number;
    cfdisTotalesPeriodo: number;
  };
  monthlyTrend: Array<{
    periodo: number;
    mesNombre: string;
    ingresos: number;
    egresos: number;
    utilidad: number;
  }>;
  recentPolizas: Poliza[];
  pendingCfdis: CfdiDocument[];
}

export interface DashboardTrialBalanceSummary {
  isBalanced: boolean;
  totalCargos: number;
  totalAbonos: number;
  difference: number;
}

/** Ronda 16 (P0-24): movimientos de pólizas CIERRE_ANUAL por account_id, serializables (JSON). */
export type ClosingMovementsRecord = Record<string, { cargoCents: number; abonoCents: number }>;

export interface FinancialStatementsResponse {
  businessSegmentId?: string;
  company: Company;
  ejercicio: number;
  periodo: number;
  /** Solo en Periodo 13 con póliza CIERRE_ANUAL: permite reconstruir saldos pre-cierre en el cliente. */
  closingMovementsByAccountId?: ClosingMovementsRecord;
  trialBalance: AccountWithBalance[];
  totals: {
    initialDeudor: number;
    initialAcreedor: number;
    totalCargos: number;
    totalAbonos: number;
    finalDeudor: number;
    finalAcreedor: number;
  };
  incomeStatement: {
    ingresos: AccountWithBalance[];
    totalIngresos: number;
    costos: AccountWithBalance[];
    totalCostos: number;
    utilidadBruta: number;
    gastos: AccountWithBalance[];
    totalGastos: number;
    utilidadOperativa?: number;
    rifProductos?: AccountWithBalance[];
    totalRifProductos?: number;
    rifGastos?: AccountWithBalance[];
    totalRifGastos?: number;
    rifNeto?: number;
    utilidadAntesImpuestos?: number;
    isrEjercicio?: AccountWithBalance[];
    totalIsr?: number;
    utilidadNeta: number;
    isPreCloseP13?: boolean;
    periodTotals?: {
      totalIngresos: number;
      totalCostos: number;
      utilidadBruta: number;
      totalGastos: number;
      utilidadOperativa: number;
      totalRifProductos: number;
      totalRifGastos: number;
      rifNeto: number;
      utilidadAntesImpuestos: number;
      totalIsr: number;
      utilidadNeta: number;
    };
  };
  balanceSheet: {
    activos: AccountWithBalance[];
    totalActivo: number;
    pasivos: AccountWithBalance[];
    totalPasivo: number;
    capital: AccountWithBalance[];
    totalCapitalBase: number;
    utilidadEjercicio: number;
    totalPasivoMasCapital: number;
    isBalanced: boolean;
    nifB6?: {
      activoCirculante: AccountWithBalance[];
      totalActivoCirculante: number;
      activoNoCirculante: AccountWithBalance[];
      totalActivoNoCirculante: number;
      pasivoCortoPlazo: AccountWithBalance[];
      totalPasivoCortoPlazo: number;
      pasivoLargoPlazo: AccountWithBalance[];
      totalPasivoLargoPlazo: number;
      capitalContribuido: AccountWithBalance[];
      totalCapitalContribuido: number;
      capitalGanado: AccountWithBalance[];
      totalCapitalGanado: number;
    };
  };
}

export interface AccountLedgerEntry {
  movementId: string;
  polizaId: string;
  fecha: string;
  periodo: number;
  tipoPoliza: PolizaType;
  folioPoliza: number;
  accountCode: string;
  accountName: string;
  referencia: string;
  concepto: string;
  cfdiUuid: string | null;
  cargo: number;
  abono: number;
  runningBalance: number;
}

export interface AccountLedgerResponse {
  account: Account;
  ejercicio: number;
  periodo: number;
  initialBalance: number;
  totalCharges: number;
  totalCredits: number;
  finalBalance: number;
  entries: AccountLedgerEntry[];
}
