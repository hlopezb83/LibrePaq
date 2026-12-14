import type { CfdiDocument, Company, FiscalWorkpaperResponse, ThirdPartyRecord } from '../types';
import type { AccountingRuleRecord } from '../types/accounting-rules.types';
import { type Art5IvaBreakdown } from './cash-basis-article5';

export interface Efos69bWarning {
  uuid: string;
  rfc: string;
  severity: 'DEFINITIVO' | 'PRESUNTO';
  fecha: string;
  total: number;
  message: string;
}

export interface CashBasisFiscalParams {
  company: Company;
  ejercicio: number;
  periodo: number;
  cfdis: readonly CfdiDocument[];
  polizaIdsInPeriod?: ReadonlySet<string>;
  baseContableDevengada?: number;
  rules?: readonly AccountingRuleRecord[];
  thirdParties?: readonly ThirdPartyRecord[];
}

export interface CashBasisFiscalResult {
  isCashBasisRegime: boolean;
  hasCfdiCashActivity: boolean;
  hasEmitidosCashActivity: boolean;
  hasRecibidosCashActivity: boolean;
  hasPayrollCashActivity: boolean;
  hasUnpaidPpdInScope: boolean;
  ingresosPeriodo: number;
  ingresosAcumulados: number;
  deduccionesPeriodo: number;
  deduccionesAcumuladas: number;
  ivaTrasladadoCobradoPeriodo: number;
  ivaAcreditablePagadoPeriodo: number;
  ivaRetenidoFavorPeriodo: number;
  ivaRetenidoPorPagarPeriodo: number;
  isrRetenidoPorPagarPeriodo: number;
  isrRetenidoFavorAcumulado?: number;
  isrRetenidoFavorMesPeriodo?: number;
  cashBasisSummary: NonNullable<FiscalWorkpaperResponse['cashBasisSummary']>;
  resicoThresholdAlert: NonNullable<FiscalWorkpaperResponse['resicoThresholdAlert']>;
  ivaBreakdown: NonNullable<FiscalWorkpaperResponse['ivaBreakdown']>;
  art5IvaBreakdown: Art5IvaBreakdown;
  efos69bWarnings: Efos69bWarning[];
}
