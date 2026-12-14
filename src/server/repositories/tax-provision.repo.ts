import { db } from '../connection';
import {
  assertAccountingInvariant,
  buildExchangeFluctuationMovements,
  buildTaxProvisionMovements,
  fromCents,
  toCents
} from '../../shared/accounting-engine';
import { getDefaultDateForPeriod } from '../../shared/date-utils';
import { isTaxProvisionPoliza } from '../../shared/engine/tax-provision-detect.helper';
import type { Poliza } from '../../shared/types';
import { createPolizaTransaction, getPolizas } from './polizas.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getFiscalWorkpaperReport } from './fiscal.repo';
import { computeTrialBalance } from './trial-balance.repo';

export function generateExchangeFluctuationPoliza(
  companyId: string,
  ejercicio: number,
  periodo: number
): Poliza {
  assertPeriodOpen(companyId, ejercicio, periodo);

  const existing = getPolizas(companyId, ejercicio, periodo);
  const hasExchangePoliza = existing.some((p) => {
    const lower = p.concepto.toLowerCase();
    return (
      lower.includes('fluctuación cambiaria') ||
      lower.includes('fluctuacion cambiaria') ||
      p.movements.some((m) => m.referencia.startsWith('TC-DOF-'))
    );
  });
  assertAccountingInvariant(
    !hasExchangePoliza,
    'DUPLICATE_EXCHANGE_POLIZA',
    `Ya existe una póliza de fluctuación cambiaria USD registrada para ${ejercicio}-${String(periodo).padStart(2, '0')}.`
  );

  const wp = getFiscalWorkpaperReport(companyId, ejercicio, periodo);
  const accounts = computeTrialBalance(companyId, ejercicio, periodo);
  const usdAccById = new Map(
    accounts.filter((a) => a.isAffectable && a.currency === 'USD').map((a) => [a.id, a])
  );
  const meBalancesByAccountId = new Map<string, number>();
  if (usdAccById.size > 0) {
    const placeholders = Array.from(usdAccById.keys()).map(() => '?').join(', ');
    const rows = db
      .query<{
      account_id: string;
      sum_cargo_me: number;
      sum_abono_me: number;
    }, [string, number, number, number, ...string[]]>(
        `
        SELECT m.account_id, COALESCE(SUM(m.cargo_me), 0) AS sum_cargo_me, COALESCE(SUM(m.abono_me), 0) AS sum_abono_me
        FROM poliza_movements m
        INNER JOIN polizas p ON m.poliza_id = p.id
        WHERE p.company_id = ?
          AND (p.ejercicio < ? OR (p.ejercicio = ? AND p.periodo <= ?))
          AND m.account_id IN (${placeholders})
          AND (m.cargo_me IS NOT NULL OR m.abono_me IS NOT NULL)
        GROUP BY m.account_id
      `
      )
      .all(companyId, ejercicio, ejercicio, periodo, ...usdAccById.keys());
    for (const r of rows) {
      const acc = usdAccById.get(r.account_id);
      if (!acc) continue;
      const cargoCents = toCents(Number(r.sum_cargo_me || 0));
      const abonoCents = toCents(Number(r.sum_abono_me || 0));
      const netCents = acc.nature === 'ACREEDORA' ? abonoCents - cargoCents : cargoCents - abonoCents;
      meBalancesByAccountId.set(r.account_id, fromCents(netCents));
    }
  }
  const plan = buildExchangeFluctuationMovements(wp, accounts, { meBalancesByAccountId });
  const fecha = getDefaultDateForPeriod(ejercicio, periodo);

  return createPolizaTransaction({
    companyId,
    ejercicio,
    periodo,
    tipo: 'DIARIO',
    fecha,
    concepto: plan.concept,
    cfdiUuid: null,
    origin: 'MANUAL',
    systemJobKey: `EXCHANGE_FLUCTUATION:${ejercicio}-${String(periodo).padStart(2, '0')}`,
    movements: plan.movements
  });
}

export function generateTaxProvisionPoliza(
  companyId: string,
  ejercicio: number,
  periodo: number
): Poliza {
  assertPeriodOpen(companyId, ejercicio, periodo);

  const existing = getPolizas(companyId, ejercicio, periodo);
  const hasProvisionPoliza = existing.some((p) => isTaxProvisionPoliza(p, periodo));
  assertAccountingInvariant(
    !hasProvisionPoliza,
    'DUPLICATE_TAX_PROVISION',
    `Ya existe una póliza de provisión de impuestos ISR/IVA registrada para ${ejercicio}-${String(periodo).padStart(2, '0')}.`
  );

  const wp = getFiscalWorkpaperReport(companyId, ejercicio, periodo);
  const accounts = computeTrialBalance(companyId, ejercicio, periodo);
  const movements = buildTaxProvisionMovements(wp, accounts, periodo, ejercicio, {
    roundArt20Cff: true
  });
  const fecha = getDefaultDateForPeriod(ejercicio, periodo);

  return createPolizaTransaction({
    companyId,
    ejercicio,
    periodo,
    tipo: 'DIARIO',
    fecha,
    concepto: `Póliza de Provisión de Impuestos Federales ISR e IVA (${periodo}/${ejercicio})`,
    cfdiUuid: null,
    origin: 'MANUAL',
    systemJobKey: `TAX_PROVISION:${ejercicio}-${String(periodo).padStart(2, '0')}`,
    movements
  });
}
