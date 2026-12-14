import { toCents } from './invariants-and-math';
import { calculateArt106PfIsr } from './art106-tax.engine';
import { type FiscalWorkpaperInput } from './fiscal-workpaper-input';

/**
 * Determina la tasa mensual progresiva de ISR RESICO Personas Físicas (Art. 113-E LISR).
 */
export function calculateResicoPfRate(monthlyRevenueCents: number): number {
  const rev = monthlyRevenueCents / 100;
  if (rev <= 25000) return 1.0;
  if (rev <= 50000) return 1.1;
  if (rev <= 83333.33) return 1.5;
  if (rev <= 208333.33) return 2.0;
  return 2.5;
}

export function computeProvisionalIsr(params: FiscalWorkpaperInput) {
  const { company, ejercicio, periodo, parameters, ingresosPeriodo, ingresosAcumuladosEjercicio,
    deduccionesAutorizadasPeriodo, isrRetenidoFavorPeriodo } = params;
  const regimenClave = company.regimenFiscal.slice(0, 3);
  const esResico = regimenClave === '626';
  const isPersonaFisica = company.rfc.trim().length === 13;

  const ingresosAcumCents = toCents(ingresosAcumuladosEjercicio);
  const ingresosMesCents = toCents(ingresosPeriodo);
  const deduccionesMesCents = toCents(deduccionesAutorizadasPeriodo);
  const deduccionesAcumCents = toCents(
    params.deduccionesAcumuladasEjercicio !== undefined
      ? params.deduccionesAcumuladasEjercicio
      : deduccionesAutorizadasPeriodo
  );
  const cu = Math.max(0, Math.min(1, parameters.coeficienteUtilidad));
  const perdidasDisponiblesCents = toCents(parameters.perdidasFiscalesPendientes);
  const pagosPreviosCents = toCents(parameters.pagosProvisionalesAnteriores);
  const ptuPagadaCents = Math.max(0, toCents(parameters.ptuPagadaEjercicio ?? 0));
  const isrRetenidoAcreditableCents = toCents(isrRetenidoFavorPeriodo);
  const effectiveMes = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const mesPagoPtu = Math.max(1, Math.min(12, Math.trunc(parameters.mesPagoPtu ?? (isPersonaFisica ? 6 : 5))));

  let utilidadFiscalEstimadaCents: number;
  let perdidasAplicadasCents: number;
  let ptuDeducibleCents: number;
  let baseGravableIsrCents: number;
  let tasaIsrPct: number;
  let isrCausadoCents: number;
  let isrNetoAPagarCents: number;

  if (esResico && isPersonaFisica) {
    const positiveMesCents = Math.max(0, ingresosMesCents);
    utilidadFiscalEstimadaCents = positiveMesCents;
    perdidasAplicadasCents = 0;
    ptuDeducibleCents = 0;
    baseGravableIsrCents = positiveMesCents;
    tasaIsrPct = calculateResicoPfRate(positiveMesCents);
    isrCausadoCents = Math.round(baseGravableIsrCents * (tasaIsrPct / 100));
    isrNetoAPagarCents = Math.max(0, isrCausadoCents - isrRetenidoAcreditableCents);
  } else if (esResico && !isPersonaFisica) {
    ptuDeducibleCents = effectiveMes >= mesPagoPtu ? ptuPagadaCents : 0;
    utilidadFiscalEstimadaCents = Math.max(0, ingresosAcumCents - deduccionesAcumCents - ptuDeducibleCents);
    perdidasAplicadasCents = Math.min(utilidadFiscalEstimadaCents, perdidasDisponiblesCents);
    baseGravableIsrCents = Math.max(0, utilidadFiscalEstimadaCents - perdidasAplicadasCents);
    tasaIsrPct = 30.0;
    isrCausadoCents = Math.round(baseGravableIsrCents * 0.30);
    isrNetoAPagarCents = Math.max(
      0,
      isrCausadoCents - pagosPreviosCents - isrRetenidoAcreditableCents
    );
  } else if (isPersonaFisica && !esResico) {
    ptuDeducibleCents = effectiveMes >= mesPagoPtu ? ptuPagadaCents : 0;
    utilidadFiscalEstimadaCents = Math.max(0, ingresosAcumCents - deduccionesAcumCents - ptuDeducibleCents);
    perdidasAplicadasCents = Math.min(utilidadFiscalEstimadaCents, perdidasDisponiblesCents);
    baseGravableIsrCents = Math.max(0, utilidadFiscalEstimadaCents - perdidasAplicadasCents);
    const pfCalc = calculateArt106PfIsr(baseGravableIsrCents, periodo, ejercicio);
    tasaIsrPct = pfCalc.effectiveRatePct;
    isrCausadoCents = pfCalc.isrCents;
    isrNetoAPagarCents = Math.max(
      0,
      isrCausadoCents - pagosPreviosCents - isrRetenidoAcreditableCents
    );
  } else {
    ptuDeducibleCents =
      effectiveMes >= 5 ? Math.round((ptuPagadaCents * (effectiveMes - 4)) / 8) : 0;
    utilidadFiscalEstimadaCents = Math.max(0, Math.round(ingresosAcumCents * cu) - ptuDeducibleCents);
    perdidasAplicadasCents = Math.min(utilidadFiscalEstimadaCents, perdidasDisponiblesCents);
    baseGravableIsrCents = Math.max(0, utilidadFiscalEstimadaCents - perdidasAplicadasCents);
    tasaIsrPct = 30.0;
    isrCausadoCents = Math.round(baseGravableIsrCents * 0.30);
    isrNetoAPagarCents = Math.max(
      0,
      isrCausadoCents - pagosPreviosCents - isrRetenidoAcreditableCents
    );
  }
  return {
    regimenClave, esResico, ingresosAcumCents, ingresosMesCents, deduccionesMesCents,
    deduccionesAcumCents, cu, pagosPreviosCents, isrRetenidoAcreditableCents,
    utilidadFiscalEstimadaCents, perdidasAplicadasCents, ptuDeducibleCents, baseGravableIsrCents,
    tasaIsrPct, isrCausadoCents, isrNetoAPagarCents
  };
}
