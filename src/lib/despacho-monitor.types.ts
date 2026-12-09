export type FielTrafficLightStatus = 'VIGENTE' | 'POR_VENCER' | 'VENCIDA' | 'SIN_FIEL';
export type MonitorOverallStatus = 'VERDE' | 'AMARILLO' | 'ROJO';

export interface DespachoClientHealthRow {
  companyId: string;
  companyName: string;
  rfc: string;
  regimenFiscal: string;
  ejercicio: number;
  periodo: number;
  periodLockStatus: 'ABIERTO' | 'BLOQUEADO_SAT';
  pendingCfdisCount: number;
  monthCfdisCount?: number;
  efosAlertsCount?: number;
  pendingBankLinesCount: number;
  hasSavedTaxParams: boolean;
  ivaNetoAPagar: number;
  isrNetoAPagar: number;
  isrRetenidoPorPagar?: number;
  ivaRetenidoPorPagar?: number;
  dia17Ready: boolean;
  fielStatus: FielTrafficLightStatus;
  fielValidTo: string | null;
  fielDaysRemaining: number | null;
  overallTrafficLight: MonitorOverallStatus;
}
