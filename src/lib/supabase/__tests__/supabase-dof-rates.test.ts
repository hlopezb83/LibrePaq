import { describe, expect, it } from 'bun:test';
import { computePreviousWindowStart, resolveDofMonthlyFallback } from '../supabase-dof-rates';

describe('supabase-dof-rates', () => {
  it('computePreviousWindowStart calcula correctamente la ventana hacia atrás para buscar el día hábil anterior', () => {
    expect(computePreviousWindowStart('2026-10-15', 10)).toBe('2026-10-05');
    expect(computePreviousWindowStart('2026-03-02', 10)).toBe('2026-02-20');
  });

  it('resolveDofMonthlyFallback retorna la tasa DOF mensual oficial del catálogo para la fecha dada', () => {
    const res = resolveDofMonthlyFallback('2026-08-19');
    expect(res.source).toBe('DOF_MENSUAL');
    expect(res.rate).toBe(17.0664);
    expect(res.referenceLabel).toBe('Ref. DOF P08/2026');
  });
});
