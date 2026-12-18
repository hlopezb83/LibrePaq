import { isPpdPendingRetentionAccount } from './fiscal-trial-balance.helper';
import type { AccountWithBalance, CfdiDocument } from '../types';
import type { PayrollAmarreStatus, PayrollPeriodSummary } from '../types/payroll-summary.types';
import { fromCents, toCents } from './invariants-and-math';
import { filterPeriodNominaCfdis, parseNominaCfdiMetrics } from './payroll-summary-helpers';

export function computePayrollPeriodSummary(params: {
  cfdis: readonly CfdiDocument[];
  trialBalance: readonly AccountWithBalance[];
  ejercicio: number;
  periodo: number;
}): PayrollPeriodSummary {
  const { cfdis, trialBalance, ejercicio, periodo } = params;
  const nominaCfdis = filterPeriodNominaCfdis(cfdis, ejercicio, periodo);
  let percepcionesCents = 0, subsidioCents = 0, subsidioCausadoCents = 0, isrCfdisCents = 0, imssObreroCents = 0, netoCents = 0;

  for (const cfdi of nominaCfdis) {
    const m = parseNominaCfdiMetrics(cfdi);
    percepcionesCents += Math.round(toCents(m.percepciones) * m.rate);
    subsidioCents += Math.round(toCents(m.subsidioEfectivo) * m.rate);
    subsidioCausadoCents += Math.round(toCents(m.subsidioCausado) * m.rate);
    isrCfdisCents += Math.round(toCents(m.isrRet) * m.rate);
    imssObreroCents += Math.round(toCents(m.imssObrero) * m.rate);
    netoCents += Math.round(toCents(cfdi.total) * m.rate);
  }

  const satPayrollIsrAccounts = trialBalance.filter(
    (a) => a.isAffectable && !isPpdPendingRetentionAccount(a) && ((a.satGroupCode ?? '').startsWith('216.01') || (a.satGroupCode ?? '').startsWith('216.02'))
  );
  const payrollIsrAccounts = satPayrollIsrAccounts.length > 0
    ? satPayrollIsrAccounts
    : trialBalance.filter((a) => a.isAffectable && a.code === '216-01-001');

  let librosCents = 0;
  for (const acc of payrollIsrAccounts) {
    const creditsCents = toCents(acc.periodCredits);
    librosCents += creditsCents > 0 || toCents(acc.periodCharges) > 0 || toCents(acc.initialBalanceComputed) !== 0
      ? creditsCents
      : Math.max(0, toCents(acc.finalBalance));
  }
  const diffCents = isrCfdisCents - librosCents;
  const amarreStatus: PayrollAmarreStatus =
    nominaCfdis.length === 0 && librosCents === 0 ? 'SIN_NOMINA' : diffCents === 0 ? 'CUADRADO' : 'DIFERENCIA';

  return {
    ejercicio, periodo, nominaCount: nominaCfdis.length,
    totalPercepciones: fromCents(percepcionesCents), totalSubsidioEmpleo: fromCents(subsidioCents),
    subsidioEfectivo: fromCents(subsidioCents), subsidioCausado: fromCents(subsidioCausadoCents),
    isrRetenidoCfdis: fromCents(isrCfdisCents), imssObreroEstimado: fromCents(imssObreroCents),
    totalNetoPagado: fromCents(netoCents), isrRetenidoLibros: fromCents(librosCents),
    diferenciaIsrAmarre: fromCents(diffCents), amarreStatus,
    cuentaIsrCode: payrollIsrAccounts[0]?.code ?? '216-01-001'
  };
}
