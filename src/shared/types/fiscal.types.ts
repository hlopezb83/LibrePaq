import type { AccountWithBalance, Company } from './core.types';
export { type TaxParametersRecord, type RetencionDesgloseItem, type IsrProvisionalSummary, type IvaDefinitivoSummary, type FiscalWorkpaperResponse } from './workpaper.types';
export { type FixedAssetCategory, type FixedAssetRecord, type FixedAsset, type FixedAssetWithCalculation, type FixedAssetsResponse } from './period-assets.types';

export interface DiotSupplierRow {
  rfc: string;
  nombre: string;
  tipoTercero: '04' | '05' | '15';
  tipoOperacion: '03' | '06' | '85';
  actosPagados16: number;
  actosPagados8?: number;
  actosPagados0?: number;
  actosExentos?: number;
  importacionesTangibles16?: number;
  importacionesIntangibles16?: number;
  iepsPagado?: number;
  ivaAcreditable16: number;
  ivaRetenido: number;
  isrRetenido: number;
  totalPagado: number;
  cfdiCount: number;
  batchLine: string;
}

export interface DiotReportResponse {
  company: Company;
  ejercicio: number;
  periodo: number;
  rows: DiotSupplierRow[];
  totals: {
    actosPagados16: number;
    ivaAcreditable16: number;
    ivaRetenido: number;
    isrRetenido: number;
    ivaTrasladadoCobrado: number;
    ivaNetoCargoFavor: number;
  };
  batchTxtContent: string;
  filename: string;
  unpostedPaidCfdisCount?: number;
}

export interface BankStatementLine {
  currency?: 'MXN' | 'USD';
  id: string;
  companyId: string;
  accountId: string;
  fecha: string;
  ejercicio: number;
  periodo: number;
  referencia: string;
  descripcion: string;
  cargoBanco: number;
  abonoBanco: number;
  matchedMovementId: string | null;
  matchedPolizaFolio: string | null;
  usdApplied?: number;
}

export interface BankReconciliationResponse {
  account: AccountWithBalance;
  ejercicio: number;
  periodo: number;
  statementLines: BankStatementLine[];
  bookMovements: Array<{
    movementId: string;
    polizaId: string;
    polizaFolio: string;
    polizaEjercicio?: number;
    polizaPeriodo?: number;
    fecha: string;
    referencia: string;
    concepto: string;
    cargoContable: number;
    abonoContable: number;
    isMatched: boolean;
  }>;
  summary: {
    saldoInicialLibros: number;
    saldoFinalLibros: number;
    totalDepositosBanco: number;
    totalRetirosBanco: number;
    movimientosConciliados: number;
    movimientosPendientesBanco: number;
    movimientosPendientesLibros: number;
    saldoBancoCierre?: number | null;
  };
}

export interface ReconciliationFormulaData {
  cargosBancoNoRegistrados: number;
  depositosBancoNoRegistrados: number;
  cargosContablesEnTransito: number;
  abonosContablesEnTransito: number;
  saldoConciliadoEstimado: number;
}

export interface SatCfdiStatusCheckResult {
  uuid: string;
  codigoEstatus: string;
  estadoSat: 'VIGENTE' | 'CANCELADO';
  esCancelable: string;
  estatusCancelacion: string;
  validacionEfos: '200_LIMPIO' | '100_PRESUNTO_O_DEFINITIVO_69B' | 'NO_VERIFICADO_TIMEOUT_SAT';
  soapEnvelopeXml: string;
  modoConsulta: 'SAT_LIVE' | 'SANDBOX_CRYPTO' | 'OFFLINE_UNVERIFIED';
}

export interface PeriodLock {
  companyId: string;
  ejercicio: number;
  periodo: number;
  isLocked: boolean;
  lockedAt: string | null;
  notes: string;
}

export type Efos69BStatus = 'LIMPIO' | 'PRESUNTO_EFOS' | 'DEFINITIVO_EFOS' | 'DESVIRTUADO';

export interface ThirdPartyRecord {
  id: string;
  companyId: string;
  rfc: string;
  nombre: string;
  rol: 'PROVEEDOR' | 'CLIENTE' | 'AMBOS';
  cuentaOperacionCode: string;
  cuentaContrapartidaCode: string;
  tipoTerceroDiot: '04' | '05' | '15';
  tipoOperacionDiot: '02' | '03' | '06' | '07' | '08' | '85' | '87';
  tasaIvaDefault: 16 | 8 | 0;
  estatus69B: Efos69BStatus;
  idFiscal?: string | null;
  pais?: string | null;
  jurisdiccionFiscal?: string | null;
  regionFronteriza?: 'NORTE' | 'SUR';
  deductiblePct?: number;
  art5IvaClassification?: 'GRAVADO' | 'EXENTO' | 'MIXTO' | null;
  updatedAt: string;
}

export type ThirdPartyInput = Omit<ThirdPartyRecord, 'id' | 'updatedAt'> & { id?: string | null };

export type * from './backup.types';

export type * from './cxc-sat.types';

export type * from './fiscal-annual.types';

export type * from './sat-fiel.types';

export type * from './segments-templates.types';

export type PeriodLockInput = Pick<PeriodLock, 'companyId' | 'ejercicio' | 'periodo' | 'isLocked'> & { notes?: string };
