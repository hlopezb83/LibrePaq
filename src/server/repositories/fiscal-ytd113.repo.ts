import { db } from '../connection';
import { fromCents } from '../../shared/accounting-engine';
import { isBankIsrRetentionAccount } from '../../shared/engine/annual-tax-inflation.helper';
import {
  computeNet113RetainedIsrCents,
  type Isr113MovementLike
} from '../../shared/engine/fiscal-trial-balance-retentions.helper';

type Ytd113Row = Isr113MovementLike & {
  code?: string | null;
  name?: string | null;
  sat_group_code?: string | null;
  is_affectable?: number | boolean | null;
};

/** ISR retenido neto acumulado (113-02-001, excluyendo bancario Art. 54) del ejercicio hasta cutoffPeriod. */
export function getYtd113IsrCharges(companyId: string, ejercicio: number, cutoffPeriod: number): number {
  const rows = db
    .query(`
      SELECT m.cargo, m.abono, m.referencia, m.concepto,
             a.code, a.name, a.sat_group_code, a.is_affectable
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      INNER JOIN accounts a ON m.account_id = a.id
      WHERE p.company_id = ? AND p.ejercicio = ? AND p.periodo >= 1 AND p.periodo <= ?
        AND (a.code = '113-02-001' OR a.sat_group_code = '113.02')
    `)
    .all(companyId, ejercicio, cutoffPeriod) as Ytd113Row[];
  const nonBankRows = rows.filter(
    (r) =>
      !isBankIsrRetentionAccount({
        isAffectable: Boolean(r.is_affectable ?? 1),
        code: r.code ?? '',
        satGroupCode: r.sat_group_code ?? '',
        name: r.name ?? ''
      })
  );
  return fromCents(computeNet113RetainedIsrCents(nonBankRows));
}
