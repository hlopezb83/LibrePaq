import { db } from '../connection';
import { fromCents } from '../../shared/accounting-engine';
import {
  computeNet113RetainedIsrCents,
  type Isr113MovementLike
} from '../../shared/engine/fiscal-trial-balance-retentions.helper';

/** ISR retenido neto acumulado (113-02-001) del ejercicio hasta cutoffPeriod. */
export function getYtd113IsrCharges(companyId: string, ejercicio: number, cutoffPeriod: number): number {
  const rows = db
    .query(`
      SELECT m.cargo, m.abono, m.referencia, m.concepto
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      INNER JOIN accounts a ON m.account_id = a.id
      WHERE p.company_id = ? AND p.ejercicio = ? AND p.periodo >= 1 AND p.periodo <= ?
        AND (a.code = '113-02-001' OR a.sat_group_code = '113.02')
    `)
    .all(companyId, ejercicio, cutoffPeriod) as Isr113MovementLike[];
  return fromCents(computeNet113RetainedIsrCents(rows));
}
