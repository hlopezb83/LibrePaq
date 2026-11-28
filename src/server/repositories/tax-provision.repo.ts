import {
  assertAccountingInvariant,
  buildExchangeFluctuationMovements,
  buildTaxProvisionMovements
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
  const plan = buildExchangeFluctuationMovements(wp, accounts);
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
