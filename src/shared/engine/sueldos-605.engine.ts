import type { CfdiDocument, Company } from '../types';
import { calculateArt152AnnualPfIsr } from './art106-tax.engine';
import { fromCents, toCents } from './invariants-and-math';
import { PERSONAL_DEDUCTION_CATALOG, type Sueldos605Alert, type Sueldos605AnnualSummary, type Sueldos605ManualInputs } from './sueldos-605.types';
import { aggregateEmployers } from './sueldos-employers';
export { parseNominaXmlTotals } from './sueldos-employers';
import { type DeductionTotals, applyAnnualDeductionCaps } from './sueldos-deduction-limits';

export * from './sueldos-605.types';

export function isCompanyRegimen605(company?: Pick<Company, 'rfc' | 'regimenFiscal'> | null): boolean {
  if (!company) return false;
  const rfc = (company.rfc || '').trim().toUpperCase();
  const reg = (company.regimenFiscal || '').trim();
  return rfc.length === 13 && reg.startsWith('605');
}

export function computeSueldos605AnnualSummary(params: {
  cfdis: readonly CfdiDocument[];
  ejercicio: number;
  manualInputs?: Partial<Sueldos605ManualInputs>;
}): Sueldos605AnnualSummary {
  const { cfdis, ejercicio } = params;
  const yearPrefix = String(ejercicio);
  const manual: Sueldos605ManualInputs = {
    interesesHipotecariosD05: Math.max(0, Number(params.manualInputs?.interesesHipotecariosD05 || 0)),
    interesesBancarios614: Math.max(0, Number(params.manualInputs?.interesesBancarios614 || 0)),
    isrRetenidoBancos614: Math.max(0, Number(params.manualInputs?.isrRetenidoBancos614 || 0)),
    nivelColegiaturaD10: params.manualInputs?.nivelColegiaturaD10 || 'BACHILLERATO'
  };

  const activeYearCfdis = cfdis.filter((c) => {
    if (c.statusSat === 'CANCELADO') return false;
    const d = (c.fechaPago || c.fecha || '').slice(0, 4);
    return d === yearPrefix;
  });

  const { totalGravadoCents, totalExentoCents, totalIsrNominaCents, recibosCount, employers } = aggregateEmployers(activeYearCfdis);

  const catAcc = new Map<string, DeductionTotals>();
  const alerts: Sueldos605Alert[] = [];
  let cashRejectedCount = 0;

  for (const c of activeYearCfdis) {
    if (c.direction !== 'RECIBIDO') continue;
    const uso = (c.usoCfdi || '').trim().toUpperCase();
    const meta = PERSONAL_DEDUCTION_CATALOG[uso];
    if (!meta) continue;
    const acc = catAcc.get(uso) ?? { cfdiCount: 0, grossCents: 0, creditCents: 0, cashRejectedCents: 0 };
    const totalCents = Math.max(0, toCents(c.total));
    if (c.tipoComprobante === 'E') {
      acc.cfdiCount += 1;
      acc.creditCents += totalCents;
    } else if (c.tipoComprobante === 'I') {
      acc.cfdiCount += 1;
      if (meta.requiresBankPayment && (c.formaPago || '').trim() === '01') {
        acc.cashRejectedCents += totalCents;
        cashRejectedCount += 1;
      } else {
        acc.grossCents += totalCents;
      }
    }
    catAcc.set(uso, acc);
  }

  if (manual.interesesHipotecariosD05 > 0) {
    const d05 = catAcc.get('D05') ?? { cfdiCount: 0, grossCents: 0, creditCents: 0, cashRejectedCents: 0 };
    d05.grossCents += toCents(manual.interesesHipotecariosD05);
    catAcc.set('D05', d05);
  }

  if (cashRejectedCount > 0) {
    alerts.push({
      id: 'cash-rejected-dxx',
      tone: 'danger',
      title: `${cashRejectedCount} deducción(es) pagadas en efectivo (01)`,
      detail: 'El Art. 151 LISR exige pago con tarjeta, transferencia o cheque para honorarios médicos, gastos médicos y colegiaturas.'
    });
  }

  const intBankCents = toCents(manual.interesesBancarios614);
  const intBankIsrCents = toCents(manual.isrRetenidoBancos614);
  const totalPercepcionesCents = totalGravadoCents + totalExentoCents;
  const ingresosTotalesCents = totalPercepcionesCents + intBankCents;
  const ingresosAcumulablesCents = totalGravadoCents + intBankCents;
  const {
    umaAnual, topeGlobalCents, deductionRows, totalFacturadasCents, totalRechazadasCents,
    totalAplicadasCents
  } = applyAnnualDeductionCaps(
    ejercicio, manual, catAcc, ingresosTotalesCents, ingresosAcumulablesCents
  );

  const baseGravableCents = Math.max(0, ingresosAcumulablesCents - totalAplicadasCents);
  const annualCalc = calculateArt152AnnualPfIsr(baseGravableCents, ejercicio);
  const totalIsrRetenidoCents = totalIsrNominaCents + intBankIsrCents;
  const saldoFinalCents = totalIsrRetenidoCents - annualCalc.isrCents;

  const motivosObligacion: string[] = [];
  if (employers.length >= 2) motivosObligacion.push(`Ingresos de ${employers.length} patrones distintos en el ejercicio`);
  if (totalPercepcionesCents > toCents(400_000)) motivosObligacion.push('Ingresos anuales superiores a $400,000 MXN');
  if (intBankCents > toCents(100_000)) motivosObligacion.push('Intereses reales superiores a $100,000 MXN');
  if (totalAplicadasCents > 0 && motivosObligacion.length === 0) {
    motivosObligacion.push('Presentación opcional conveniente para recuperar saldo a favor por deducciones personales');
  }

  return {
    ejercicio,
    recibosCount,
    employers,
    totalGravado: fromCents(totalGravadoCents),
    totalExento: fromCents(totalExentoCents),
    totalPercepciones: fromCents(totalPercepcionesCents),
    totalIsrRetenidoNomina: fromCents(totalIsrNominaCents),
    interesesBancarios614: fromCents(intBankCents),
    isrRetenidoBancos614: fromCents(intBankIsrCents),
    ingresosAcumulables: fromCents(ingresosAcumulablesCents),
    umaAnual,
    topeGlobalArt151: fromCents(topeGlobalCents),
    deductionRows,
    totalDeduccionesFacturadas: fromCents(totalFacturadasCents),
    totalDeduccionesRechazadasEfectivo: fromCents(totalRechazadasCents),
    totalDeduccionesAplicadas: fromCents(totalAplicadasCents),
    baseGravable: fromCents(baseGravableCents),
    isrCausado: fromCents(annualCalc.isrCents),
    effectiveRatePct: annualCalc.effectiveRatePct,
    totalIsrRetenido: fromCents(totalIsrRetenidoCents),
    saldoFinal: fromCents(saldoFinalCents),
    resultadoTipo: saldoFinalCents > 0 ? 'SALDO_A_FAVOR' : saldoFinalCents < 0 ? 'ISR_A_CARGO' : 'EN_CERO',
    obligadoDeclaracionAnual: employers.length >= 2 || totalPercepcionesCents > toCents(400_000) || intBankCents > toCents(100_000),
    motivosObligacion,
    alerts
  };
}
