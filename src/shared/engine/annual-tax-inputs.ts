import type { AnnualInflationResult, AnnualTaxInputs } from '../types/annual-tax.types';
import { fromCents, toCents } from './invariants-and-math';

export function buildResolvedInputs(companyId: string, ejercicio: number, inflation: AnnualInflationResult, inputs: Partial<AnnualTaxInputs>): AnnualTaxInputs {
  const clean = (v?: number) => fromCents(Math.max(0, toCents(v)));
  return {
    companyId,
    ejercicio,
    inpcCierreAnterior: inflation.inpcCierreAnterior,
    inpcCierreActual: inflation.inpcCierreActual,
    cucaInicial: clean(inputs.cucaInicial),
    aportacionesCapital: clean(inputs.aportacionesCapital),
    reduccionesCapital: clean(inputs.reduccionesCapital),
    cufinInicial: clean(inputs.cufinInicial),
    dividendosPagados: clean(inputs.dividendosPagados),
    ptuPagadaAnterior: clean(inputs.ptuPagadaAnterior),
    noDeduciblesManual: clean(inputs.noDeduciblesManual),
    deduccionesPersonales: clean(inputs.deduccionesPersonales),
    ...(inputs.sueldos605Inputs !== undefined ? { sueldos605Inputs: inputs.sueldos605Inputs } : {}),
    updatedAt: inputs.updatedAt
  };
}
