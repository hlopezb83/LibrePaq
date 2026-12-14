import type { Company, FiscalWorkpaperResponse, TaxParametersRecord } from '../types';
import { type UsdMonetaryItemInput } from './fiscal-usd-position';

export interface FiscalWorkpaperInput {
  company: Company;
  ejercicio: number;
  periodo: number;
  parameters: TaxParametersRecord;
  ingresosPeriodo: number;
  ingresosAcumuladosEjercicio: number;
  deduccionesAutorizadasPeriodo: number;
  deduccionesAcumuladasEjercicio?: number;
  ivaTrasladadoCobrado: number;
  ivaAcreditablePagado: number;
  isrRetenidoPorPagar: number;
  ivaRetenidoPorPagar: number;
  isrRetenidoFavorPeriodo: number;
  isrRetenidoMesActual?: number;
  ivaRetenidoFavorPeriodo?: number;
  usdCfdis: readonly UsdMonetaryItemInput[];
  cashBasisSummary?: FiscalWorkpaperResponse['cashBasisSummary'];
  resicoThresholdAlert?: FiscalWorkpaperResponse['resicoThresholdAlert'];
  ivaBreakdown?: FiscalWorkpaperResponse['ivaBreakdown'];
  retencionesDesglose?: FiscalWorkpaperResponse['retencionesDesglose'];
}
