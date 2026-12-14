import type { AccountWithBalance, CfdiDocument, Company, DiotReportResponse, Poliza, ThirdPartyRecord } from '../types';
import { type CfdiPeriodMismatch } from './three-way-tieout-period';
import { type CancelledCfdiWithLivePoliza } from './three-way-tieout.helpers';

export type TieoutTrafficLight = 'VERDE' | 'AMARILLO' | 'ROJO';

export type TieoutCauseCode =
  | 'MANUAL_IVA_SIN_CFDI'
  | 'CFDIS_PENDIENTES'
  | 'CFDIS_CANCELADOS_CON_POLIZA'
  | 'EFOS_69B_DEFINITIVO_CON_POLIZA'
  | 'CFDIS_DESFASE_PERIODO'
  | 'DISCREPANCIA_ADD_LIBROS'
  | 'DISCREPANCIA_DIOT_LIBROS';

export interface TieoutCause {
  code: TieoutCauseCode;
  severity: 'HIGH' | 'MEDIUM';
  title: string;
  detail: string;
  amountImpact: number;
  targetRoute: '/add' | '/polizas' | '/fiscal-bancos';
}

export interface ThreeWayTieoutInput {
  company: Company;
  ejercicio: number;
  periodo: number;
  cfdis: readonly CfdiDocument[];
  polizas: readonly Poliza[];
  trialBalance: readonly AccountWithBalance[];
  diotReport?: DiotReportResponse | null;
  thirdParties?: readonly ThirdPartyRecord[];
}

export interface ThreeWayTieoutResult {
  ejercicio: number;
  periodo: number;
  status: TieoutTrafficLight;
  satAdd: {
    ingresosNetos: number;
    gastosNetos: number;
    ivaTrasladado: number;
    ivaAcreditable: number;
    pendingCfdisCount: number;
  };
  contabilidad: {
    ingresos401_402: number;
    gastos501_601: number;
    ivaCobrado208: number;
    ivaPagado118: number;
    bancos102Cargos: number;
    bancos102Abonos: number;
    bancos102Neto: number;
  };
  diot: {
    actosPagadosTotal: number;
    actosGravados16y8: number;
    ivaAcreditablePagado: number;
    suppliersCount: number;
  };
  deltas: {
    deltaIngresos: number;
    deltaGastos: number;
    deltaIvaAcreditable: number;
    deltaIvaTrasladado: number;
    deltaIvaAcreditableDiot: number;
  };
  causes: TieoutCause[];
  cancelledWithLivePoliza: CancelledCfdiWithLivePoliza[];
  periodMismatch: CfdiPeriodMismatch[];
}
