import type { Company } from './core.types';

export interface TaxParametersRecord {
  companyId: string;
  ejercicio: number;
  periodo?: number;
  coeficienteUtilidad: number;
  perdidasFiscalesPendientes: number;
  pagosProvisionalesAnteriores: number;
  saldoFavorIvaAnterior: number;
  tipoCambioDofCierre: number;
  ptuPagadaEjercicio?: number;
  mesPagoPtu?: number;
  overridePagosAnteriores?: boolean;
  overrideSaldoFavorIva?: boolean;
  overridePerdidasFiscales?: boolean;
  ivaRetenidoEnteradoMesAnterior?: number;
  overrideIvaRetenidoEnterado?: boolean;
  /** Proyección de solo lectura. Nunca se acepta desde la captura de parámetros. */
  verifiedIva?: Record<number, { credit: number; expense: number }>;
}

export interface RetencionDesgloseItem {
  code: string;
  satGroupCode: string;
  name: string;
  tipo: 'ISR' | 'IVA';
  amount: number;
}

export interface IsrProvisionalSummary {
  regimenClave: string;
  esResico: boolean;
  ingresosPeriodo: number;
  ingresosAcumuladosEjercicio: number;
  deduccionesAutorizadasPeriodo: number;
  deduccionesAcumuladasEjercicio?: number;
  coeficienteUtilidadAplicado: number;
  ptuPagadaAplicada?: number;
  utilidadFiscalEstimada: number;
  perdidasFiscalesAplicadas: number;
  baseGravableIsr: number;
  tasaIsrPct: number;
  isrCausado: number;
  pagosProvisionalesPrevios: number;
  isrRetenidoPeriodo: number;
  isrRetenidoMesActual?: number;
  isrRetenidoBancos?: number;
  isrNetoAPagar: number;
}

export interface IvaDefinitivoSummary {
  actosGravadosCobrado16: number;
  ivaTrasladadoCobrado: number;
  ivaAcreditablePagado: number;
  ivaRetenidoPorPagar: number;
  ivaRetenidoAcreditable?: number;
  ivaRetenidoEnteradoMesAnterior?: number;
  ivaRetenidoEnteradoNoAcreditable?: number;
  ivaBrutoPorRevisar?: { folio: number; uuid: string; amount: number }[];
  saldoFavorIvaAcreditable: number;
  saldoFavorIvaAnteriorDisponible?: number;
  saldoFavorIvaAplicado?: number;
  saldoFavorIvaMes?: number;
  ivaNetoAPagar: number;
  saldoFavorIvaRemanente: number;
}

export interface FiscalWorkpaperResponse {
  company: Company;
  ejercicio: number;
  periodo: number;
  parameters: TaxParametersRecord;
  isrProvisional: IsrProvisionalSummary;
  ivaDefinitivo: IvaDefinitivoSummary;
  fluctuacionCambiaria: {
    cfdisUsdCount: number;
    saldoMonedaExtranjeraUsd: number;
    tipoCambioPromedioRegistro: number;
    tipoCambioDofCierre: number;
    valuacionLibrosMxn: number;
    valuacionCierreDofMxn: number;
    diferenciaCambiariaMxn: number;
    tipoDiferencia: 'UTILIDAD_CAMBIARIA' | 'PERDIDA_CAMBIARIA' | 'SIN_CAMBIO';
  };
  resumenLineaCapturaSat: {
    isrProvisionalAPagar: number;
    ivaDefinitivoAPagar: number;
    retencionesIsrPorEnterar: number;
    retencionesIvaPorEnterar: number;
    totalEstimadoDia17: number;
  };
  cashBasisSummary?: {
    isCashBasisRegime: boolean;
    baseContableDevengada: number;
    ingresosCobradosFlujo: number;
    deduccionesPagadasFlujo: number;
    retencionResico125: number;
    pueIngresos: number;
    repIngresos: number;
    creditNotesRestados: number;
    isrRetenidoFavorAcumulado?: number;
  };
  resicoThresholdAlert?: {
    applies: boolean;
    thresholdMxn: number;
    accumulatedRevenueMxn: number;
    utilizationPct: number;
    status: 'OK' | 'WARNING_80' | 'CRITICAL_95' | 'EXCEEDED';
    label: string;
  };
  ivaBreakdown?: {
    base16: number;
    base8: number;
    base0: number;
    baseExento: number;
    baseNoObjeto?: number;
    iepsAcreditable: number;
    prorationFactor: number;
    ivaAcreditableSinProrrateo: number;
    ivaAcreditableProrrateado: number;
  };
  art5IvaBreakdown?: {
    ivaAcreditableIntacto: number;
    ivaAcreditableMixtoSinProrrateo: number;
    ivaAcreditableMixtoProrrateado: number;
    ivaExentoNoAcreditable: number;
  };
  retencionesDesglose?: RetencionDesgloseItem[];
}

export type SaveTaxParametersPayload = {
  companyId: string;
  ejercicio: number;
  periodo?: number;
  coeficienteUtilidad?: number;
  perdidasFiscalesPendientes?: number;
  pagosProvisionalesAnteriores?: number;
  saldoFavorIvaAnterior?: number;
  tipoCambioDofCierre?: number;
  ptuPagadaEjercicio?: number;
  overridePagosAnteriores?: boolean;
  overrideSaldoFavorIva?: boolean;
  overridePerdidasFiscales?: boolean;
  ivaRetenidoEnteradoMesAnterior?: number;
  overrideIvaRetenidoEnterado?: boolean;
};
