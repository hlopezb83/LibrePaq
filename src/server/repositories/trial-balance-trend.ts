import { db } from '../connection';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { classifyPnlBucket } from '../../shared/engine/financial-reports-helpers';
import { MESES_SAT } from '../../shared/sat-constants';
import type { AccountType } from '../../shared/types';

/**
 * Optimización H-12 (NASA Power of 10 Regla 3):
 * Calcula la tendencia histórica de 6 meses en UNA SOLA consulta SQL agregada
 * por `(periodo, type)`, eliminando las 6 ejecuciones redundantes de `computeTrialBalance`.
 */
export function computeMonthlyTrendFast(
  companyId: string,
  ejercicio: number,
  monthsToQuery: readonly number[]
): Array<{
  periodo: number;
  mesNombre: string;
  ingresos: number;
  egresos: number;
  utilidad: number;
}> {
  if (monthsToQuery.length === 0) return [];
  const minMonth = Math.min(...monthsToQuery);
  const maxMonth = Math.max(...monthsToQuery);

  const rows = db
    .query<{
    periodo: number;
    account_type: AccountType;
    account_code: string | null;
    sat_group_code: string | null;
    sum_cargo: number;
    sum_abono: number;
  }, [string, number, number, number]>(`
      SELECT
        p.periodo as periodo,
        a.type as account_type,
        a.code as account_code,
        a.sat_group_code as sat_group_code,
        COALESCE(SUM(m.cargo), 0) as sum_cargo,
        COALESCE(SUM(m.abono), 0) as sum_abono
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      INNER JOIN accounts a ON m.account_id = a.id
      WHERE p.company_id = ?
        AND p.ejercicio = ?
        AND p.periodo >= ?
        AND p.periodo <= ?
        AND a.type IN ('INGRESOS', 'COSTOS', 'GASTOS')
      GROUP BY p.periodo, a.id
    `)
    .all(companyId, ejercicio, minMonth, maxMonth);

  const byPeriod = new Map<number, { ingCents: number; egrCents: number }>();
  for (const m of monthsToQuery) {
    byPeriod.set(m, { ingCents: 0, egrCents: 0 });
  }

  for (const r of rows) {
    const bucket = byPeriod.get(Number(r.periodo));
    if (!bucket) continue;
    const cargoCents = toCents(r.sum_cargo);
    const abonoCents = toCents(r.sum_abono);
    const pnlBucket = classifyPnlBucket({
      type: r.account_type,
      code: r.account_code || '',
      satGroupCode: r.sat_group_code || ''
    });
    if (pnlBucket === 'INGRESOS' || pnlBucket === 'RIF_PRODUCTOS') {
      bucket.ingCents += abonoCents - cargoCents;
    } else {
      bucket.egrCents += cargoCents - abonoCents;
    }
  }

  return monthsToQuery.map((m) => {
    const mesObj = MESES_SAT.find((item) => item.periodo === m) ?? MESES_SAT[0];
    const bucket = byPeriod.get(m) ?? { ingCents: 0, egrCents: 0 };
    return {
      periodo: m,
      mesNombre: mesObj ? mesObj.corto : `M${m}`,
      ingresos: fromCents(bucket.ingCents),
      egresos: fromCents(bucket.egrCents),
      utilidad: fromCents(bucket.ingCents - bucket.egrCents)
    };
  });
}
