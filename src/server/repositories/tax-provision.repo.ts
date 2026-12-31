import { buildTaxProvisionPlan, type ProvisionPlan } from '../../shared/engine/tax-provision.engine';
import { db } from '../connection';
import { assertAccountingInvariant, buildExchangeFluctuationMovements } from '../../shared/accounting-engine';
import { getDefaultDateForPeriod } from '../../shared/date-utils';
import { usdMovementBalances } from '../../shared/engine/fx-monetary-targets';
import { isExchangePoliza, isTaxProvisionPoliza, provisionJobKey, type ProvisionKind } from '../../shared/engine/tax-provision-detect.helper';
import type { Poliza } from '../../shared/types';
import { createPolizaTransaction, getPolizas } from './polizas.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getFiscalWorkpaperReport } from './fiscal.repo';
import { computeTrialBalance } from './trial-balance.repo';

function saveProvision(companyId: string, ejercicio: number, periodo: number, kind: ProvisionKind, plan: ProvisionPlan) {
  return createPolizaTransaction({
    companyId, ejercicio, periodo, tipo: 'DIARIO',
    fecha: getDefaultDateForPeriod(ejercicio, periodo),
    concepto: plan.concept, cfdiUuid: null, origin: 'MANUAL',
    systemJobKey: provisionJobKey(kind, ejercicio, periodo),
    movements: plan.movements
  });
}

export function generateExchangeFluctuationPoliza(
  companyId: string,
  ejercicio: number,
  periodo: number
): Poliza {
  assertPeriodOpen(companyId, ejercicio, periodo);

  const existing = getPolizas(companyId, ejercicio, periodo);
  const hasExchangePoliza = existing.some(isExchangePoliza);
  assertAccountingInvariant(
    !hasExchangePoliza,
    'DUPLICATE_EXCHANGE_POLIZA',
    `Ya existe una póliza de fluctuación cambiaria USD registrada para ${ejercicio}-${String(periodo).padStart(2, '0')}.`
  );

  const wp = getFiscalWorkpaperReport(companyId, ejercicio, periodo);
  const accounts = computeTrialBalance(companyId, ejercicio, periodo);
  const usd = usdMovementBalances(accounts);
  if (usd.accountIds.length > 0) {
    const placeholders = usd.accountIds.map(() => '?').join(', ');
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
      .all(companyId, ejercicio, ejercicio, periodo, ...usd.accountIds);
    for (const r of rows) usd.add(r.account_id, r.sum_cargo_me || 0, r.sum_abono_me || 0);
  }
  const plan = buildExchangeFluctuationMovements(wp, accounts, { meBalancesByAccountId: usd.balances() });
  return saveProvision(companyId, ejercicio, periodo, 'EXCHANGE_FLUCTUATION', plan);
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
  const plan = buildTaxProvisionPlan(wp, accounts, ejercicio, periodo);
  return saveProvision(companyId, ejercicio, periodo, 'TAX_PROVISION', plan);
}
