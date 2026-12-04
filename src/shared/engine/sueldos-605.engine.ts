import type { CfdiDocument, Company } from '../types';
import { getOfficialUmaAnual } from './annual-tax-reconcile.helper';
import { calculateArt152AnnualPfIsr } from './art106-tax.engine';
import { fromCents, toCents } from './invariants-and-math';
import {
  PERSONAL_DEDUCTION_CATALOG,
  TUITION_LEVEL_CAPS_MXN,
  type NominaEmployerSummary,
  type PersonalDeductionRow,
  type Sueldos605Alert,
  type Sueldos605AnnualSummary,
  type Sueldos605ManualInputs
} from './sueldos-605.types';

export * from './sueldos-605.types';

export function isCompanyRegimen605(company?: Pick<Company, 'rfc' | 'regimenFiscal'> | null): boolean {
  if (!company) return false;
  const rfc = (company.rfc || '').trim().toUpperCase();
  const reg = (company.regimenFiscal || '').trim();
  return rfc.length === 13 && reg.startsWith('605');
}

export function parseNominaXmlTotals(
  xmlRaw?: string | null,
  fallbackSubtotal = 0,
  fallbackIsrRetenido = 0
): { gravado: number; exento: number; totalPercepciones: number; isrRetenido: number } {
  const xml = typeof xmlRaw === 'string' ? xmlRaw : '';
  if (!xml) {
    const sub = fromCents(Math.max(0, toCents(fallbackSubtotal)));
    return { gravado: sub, exento: 0, totalPercepciones: sub, isrRetenido: fromCents(Math.max(0, toCents(fallbackIsrRetenido))) };
  }
  let gravadoCents = 0;
  let exentoCents = 0;
  for (const m of xml.matchAll(/<(?:[\w-]+:)?Percepciones\b([^>]*)>/gi)) {
    const attrs = m[1] || '';
    const gMatch = attrs.match(/TotalGravado=["']([0-9]+(?:\.[0-9]+)?)["']/i);
    const eMatch = attrs.match(/TotalExento=["']([0-9]+(?:\.[0-9]+)?)["']/i);
    if (gMatch?.[1]) gravadoCents += toCents(Number.parseFloat(gMatch[1]));
    if (eMatch?.[1]) exentoCents += toCents(Number.parseFloat(eMatch[1]));
  }
  let isrCents = 0;
  for (const m of xml.matchAll(/<(?:[\w-]+:)?Deduccion\b([^>]*)/gi)) {
    const attrs = m[1] || '';
    if (/TipoDeduccion=["']002["']/i.test(attrs)) {
      const imp = attrs.match(/Importe=["']([0-9]+(?:\.[0-9]+)?)["']/i);
      if (imp?.[1]) isrCents += toCents(Number.parseFloat(imp[1]));
    }
  }
  if (gravadoCents === 0 && exentoCents === 0 && fallbackSubtotal > 0) {
    gravadoCents = toCents(fallbackSubtotal);
  }
  if (isrCents === 0 && fallbackIsrRetenido > 0) {
    isrCents = toCents(fallbackIsrRetenido);
  }
  return {
    gravado: fromCents(gravadoCents),
    exento: fromCents(exentoCents),
    totalPercepciones: fromCents(gravadoCents + exentoCents),
    isrRetenido: fromCents(isrCents)
  };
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

  const employerMap = new Map<string, { rfc: string; nombre: string; recibosCount: number; gravadoCents: number; exentoCents: number; isrCents: number }>();
  let totalGravadoCents = 0;
  let totalExentoCents = 0;
  let totalIsrNominaCents = 0;
  let recibosCount = 0;

  for (const c of activeYearCfdis) {
    if (c.tipoComprobante !== 'N' || c.direction !== 'RECIBIDO') continue;
    recibosCount += 1;
    const parsed = parseNominaXmlTotals(c.xmlRaw, c.subtotal, c.isrRetenido);
    const gCents = toCents(parsed.gravado);
    const eCents = toCents(parsed.exento);
    const iCents = toCents(parsed.isrRetenido);
    totalGravadoCents += gCents;
    totalExentoCents += eCents;
    totalIsrNominaCents += iCents;

    const rfc = (c.emisorRfc || 'SIN_RFC').trim().toUpperCase();
    const cur = employerMap.get(rfc) ?? {
      rfc,
      nombre: c.emisorNombre || rfc,
      recibosCount: 0,
      gravadoCents: 0,
      exentoCents: 0,
      isrCents: 0
    };
    cur.recibosCount += 1;
    cur.gravadoCents += gCents;
    cur.exentoCents += eCents;
    cur.isrCents += iCents;
    employerMap.set(rfc, cur);
  }

  const employers: NominaEmployerSummary[] = Array.from(employerMap.values())
    .map((e) => ({
      rfc: e.rfc,
      nombre: e.nombre,
      recibosCount: e.recibosCount,
      gravado: fromCents(e.gravadoCents),
      exento: fromCents(e.exentoCents),
      totalPercepciones: fromCents(e.gravadoCents + e.exentoCents),
      isrRetenido: fromCents(e.isrCents)
    }))
    .sort((a, b) => b.totalPercepciones - a.totalPercepciones);

  const catAcc = new Map<string, { cfdiCount: number; grossCents: number; creditCents: number; cashRejectedCents: number }>();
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
  const umaAnual = getOfficialUmaAnual(ejercicio);
  const fiveUmasCents = toCents(umaAnual * 5);
  const fifteenPctCents = Math.round(ingresosTotalesCents * 0.15);
  const topeGlobalCents = Math.min(fifteenPctCents, fiveUmasCents);

  let remainingGlobalCents = topeGlobalCents;
  const deductionRows: PersonalDeductionRow[] = [];
  let totalFacturadasCents = 0;
  let totalRechazadasCents = 0;
  let totalAplicadasCents = 0;

  for (const code of Object.keys(PERSONAL_DEDUCTION_CATALOG)) {
    const meta = PERSONAL_DEDUCTION_CATALOG[code]!;
    const acc = catAcc.get(code) ?? { cfdiCount: 0, grossCents: 0, creditCents: 0, cashRejectedCents: 0 };
    const netBeforeCapCents = Math.max(0, acc.grossCents - acc.creditCents);
    if (acc.cfdiCount === 0 && netBeforeCapCents === 0 && acc.cashRejectedCents === 0) continue;

    let appliedCents = netBeforeCapCents;
    let capNote: string | undefined;

    if (code === 'D04') {
      const capD04 = Math.round(ingresosAcumulablesCents * 0.07);
      appliedCents = Math.min(netBeforeCapCents, capD04);
      if (netBeforeCapCents > capD04) capNote = 'Topado al 7% de ingresos acumulables';
    } else if (code === 'D06') {
      const capD06 = Math.min(Math.round(ingresosAcumulablesCents * 0.10), fiveUmasCents);
      appliedCents = Math.min(netBeforeCapCents, capD06);
      if (netBeforeCapCents > capD06) capNote = 'Topado al menor entre 10% o 5 UMAs';
    } else if (code === 'D10') {
      const level = TUITION_LEVEL_CAPS_MXN[manual.nivelColegiaturaD10];
      const capD10 = toCents(level.cap);
      appliedCents = Math.min(netBeforeCapCents, capD10);
      if (netBeforeCapCents > capD10) capNote = `Topado a ${level.label}`;
    } else {
      appliedCents = Math.min(netBeforeCapCents, remainingGlobalCents);
      remainingGlobalCents = Math.max(0, remainingGlobalCents - appliedCents);
      if (netBeforeCapCents > appliedCents) capNote = 'Limitado por tope global Art. 151';
    }

    if (acc.creditCents > acc.grossCents) {
      capNote = 'Nota de crédito supera monto facturado';
    }

    totalFacturadasCents += acc.grossCents;
    totalRechazadasCents += acc.cashRejectedCents;
    totalAplicadasCents += appliedCents;
    deductionRows.push({
      code,
      label: meta.label,
      cfdiCount: acc.cfdiCount,
      grossAmount: fromCents(acc.grossCents),
      creditNotesAmount: fromCents(acc.creditCents),
      rejectedCashAmount: fromCents(acc.cashRejectedCents),
      deductibleBeforeCap: fromCents(netBeforeCapCents),
      appliedAmount: fromCents(appliedCents),
      exemptFromGlobalCap: meta.exemptFromGlobalCap,
      capNote
    });
  }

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
