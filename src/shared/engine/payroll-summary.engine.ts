import type { AccountWithBalance, CfdiDocument, Poliza } from '../types';
import type { PayrollAmarreStatus, PayrollPeriodSummary } from '../types/payroll-summary.types';
import { fromCents, toCents } from './invariants-and-math';
import { filterPeriodNominaCfdis, getSubsidioEmpleoTopeMensual, isPayrollNetoPaymentPoliza, parseNominaCfdiMetrics, sumTrialAccs } from './payroll-summary-helpers';
export { MEXICO_ISN_RATES, computeSuaAndIsnProvision } from './payroll-provisions';
import { computePayrollPeriodSummary } from './payroll-period';
export { computePayrollPeriodSummary } from './payroll-period';

export interface PayrollAmarreRubro {
  key: 'SUELDOS' | 'ISR' | 'IMSS' | 'NETO';
  label: string;
  cuentaRef: string;
  cfdiAmount: number;
  librosAmount: number;
  diferencia: number;
  status: PayrollAmarreStatus;
}

export interface PayrollReceiptDetail {
  cfdiId: string; uuid: string; serieFolio: string; fecha: string; rfc: string; nombre: string;
  numDiasPagados: number; sbc: number; percepciones: number; gravado: number; exento: number;
  subsidio: number; isrRetenido: number; imssObrero: number; netoPagado: number;
}

export interface SubsidioCurpAlert {
  curp: string;
  rfc: string;
  nombre: string;
  subsidioCausadoAcumulado: number;
  topeMensual: number;
  excedente: number;
  alert: string;
}

export interface PayrollExtendedAmarre {
  summary: PayrollPeriodSummary;
  rubros: PayrollAmarreRubro[];
  exentosStats: { totalGravado: number; totalExento: number; deducible53Pct: number; deducible47Pct: number; noDeducible47Pct: number; noDeducible53Pct: number };
  infonavitEstimate: { umaDiaria: number; baseSbcCapped: number; infonavit5Pct: number; usedXmlSbc: boolean; receiptsWithSbc: number; totalReceipts: number; warning: string | null };
  receipts: PayrollReceiptDetail[];
  subsidioAlerts: SubsidioCurpAlert[];
}

function extractCurpFromNominaXml(xmlRaw: string, fallback: string): string {
  const match = /\bCurp\s*=\s*["']([A-Z0-9]{18})["']/i.exec(xmlRaw);
  return (match?.[1] ?? fallback).trim().toUpperCase();
}

export function getUmaDiaria(ejercicio: number, periodo?: number): number {
  const umaYear = periodo === 1 ? ejercicio - 1 : ejercicio;
  return umaYear >= 2026 ? 117.31 : umaYear === 2025 ? 113.14 : 108.57;
}

export function computePayrollExtendedAmarre(params: {
  cfdis: readonly CfdiDocument[]; trialBalance: readonly AccountWithBalance[]; polizas?: readonly Poliza[]; ejercicio: number; periodo: number;
}): PayrollExtendedAmarre {
  const { cfdis, trialBalance, polizas = [], ejercicio, periodo } = params;
  const summary = computePayrollPeriodSummary({ cfdis, trialBalance, ejercicio, periodo });
  const nominaCfdis = filterPeriodNominaCfdis(cfdis, ejercicio, periodo);
  const umaDiaria = getUmaDiaria(ejercicio, periodo);
  const maxDaysInMonth = periodo >= 1 && periodo <= 12 ? new Date(ejercicio, periodo, 0).getDate() : 30;
  const usedDaysByEmp = new Map<string, number>();
  let gravadoCents = 0, exentoCents = 0, sbcBaseCents = 0, receiptsWithSbc = 0;
  const nominaUuids = new Set<string>();
  const receipts: PayrollReceiptDetail[] = [];
  const subsidioByCurp = new Map<string, { curp: string; rfc: string; nombre: string; causadoCents: number }>();

  for (const cfdi of nominaCfdis) {
    nominaUuids.add(cfdi.uuid.toUpperCase());
    const m = parseNominaCfdiMetrics(cfdi);
    const curp = extractCurpFromNominaXml(cfdi.xmlRaw, cfdi.receptorRfc || cfdi.id);
    const subsidioCausadoCents = Math.round(toCents(m.subsidioCausado) * m.rate);
    if (subsidioCausadoCents > 0) {
      const prevSub = subsidioByCurp.get(curp);
      subsidioByCurp.set(curp, {
        curp,
        rfc: cfdi.receptorRfc,
        nombre: cfdi.receptorNombre,
        causadoCents: (prevSub?.causadoCents ?? 0) + subsidioCausadoCents
      });
    }
    if (m.tipoNomina !== 'E' && m.sbc > 0 && m.numDiasPagados > 0) {
      const empKey = (cfdi.receptorRfc || cfdi.id).trim().toUpperCase();
      const prevDays = usedDaysByEmp.get(empKey) ?? 0;
      const effectiveDays = Math.min(m.numDiasPagados, Math.max(0, maxDaysInMonth - prevDays));
      usedDaysByEmp.set(empKey, prevDays + effectiveDays);
      receiptsWithSbc += 1;
      if (effectiveDays > 0) {
        sbcBaseCents += Math.round(toCents(Math.min(m.sbc, 25 * umaDiaria) * effectiveDays) * m.rate);
      }
    }
    gravadoCents += Math.round(toCents(m.gravado) * m.rate);
    exentoCents += Math.round(toCents(m.exento) * m.rate);
    receipts.push({
      cfdiId: cfdi.id, uuid: cfdi.uuid,
      serieFolio: cfdi.serie && cfdi.folio ? `${cfdi.serie}-${cfdi.folio}` : cfdi.folio || cfdi.uuid.slice(0, 8),
      fecha: (cfdi.fechaPago || cfdi.fecha).slice(0, 10), rfc: cfdi.receptorRfc, nombre: cfdi.receptorNombre,
      numDiasPagados: m.numDiasPagados, sbc: m.sbc,
      percepciones: fromCents(Math.round(toCents(m.percepciones) * m.rate)),
      gravado: fromCents(Math.round(toCents(m.gravado) * m.rate)),
      exento: fromCents(Math.round(toCents(m.exento) * m.rate)),
      subsidio: fromCents(Math.round(toCents(m.subsidio) * m.rate)),
      isrRetenido: fromCents(Math.round(toCents(m.isrRet) * m.rate)),
      imssObrero: fromCents(Math.round(toCents(m.imssObrero) * m.rate)),
      netoPagado: fromCents(Math.round(toCents(cfdi.total) * m.rate))
    });
  }

  const sueldosAccs = trialBalance.filter((a) => a.isAffectable && (a.code === '601-01-001' || (a.code.startsWith('601-') && /sueldo|salario|aguinaldo|vacacion|prima|bono|prevision|nomina/i.test(a.name))));
  const imssAccs = trialBalance.filter((a) => a.isAffectable && a.code.startsWith('211-01') && a.code !== '211-01-002' && !/patronal|sua|\bisn\b|sobre n[oó]mina/i.test(a.name));
  const sueldosLibrosCents = sumTrialAccs(sueldosAccs, 'cargo');
  const imssLibrosCents = sumTrialAccs(imssAccs, 'abono');

  let bancosNetoCents = 0;
  for (const p of polizas) {
    if (!isPayrollNetoPaymentPoliza(p, nominaUuids)) continue;
    for (const mov of p.movements) {
      if (mov.accountCode.startsWith('102-') || mov.accountCode.startsWith('101-')) bancosNetoCents += toCents(mov.abono);
    }
  }

  const mkStatus = (cfdiAmt: number, libAmt: number): PayrollAmarreStatus =>
    nominaCfdis.length === 0 && libAmt === 0 ? 'SIN_NOMINA' : toCents(cfdiAmt) === toCents(libAmt) ? 'CUADRADO' : 'DIFERENCIA';
  const sueldosLibros = fromCents(sueldosLibrosCents), imssLibros = fromCents(imssLibrosCents), bancosNeto = fromCents(bancosNetoCents);
  const rubros: PayrollAmarreRubro[] = [
    { key: 'SUELDOS', label: 'Sueldos y Percepciones (601)', cuentaRef: sueldosAccs[0]?.code ?? '601-01-001', cfdiAmount: summary.totalPercepciones, librosAmount: sueldosLibros, diferencia: fromCents(toCents(summary.totalPercepciones) - sueldosLibrosCents), status: mkStatus(summary.totalPercepciones, sueldosLibros) },
    { key: 'ISR', label: 'ISR Retenido Salarios (216-01)', cuentaRef: summary.cuentaIsrCode, cfdiAmount: summary.isrRetenidoCfdis, librosAmount: summary.isrRetenidoLibros, diferencia: summary.diferenciaIsrAmarre, status: summary.amarreStatus },
    { key: 'IMSS', label: 'IMSS Obrero Retenido (211-01)', cuentaRef: imssAccs[0]?.code ?? '211-01-001', cfdiAmount: summary.imssObreroEstimado, librosAmount: imssLibros, diferencia: fromCents(toCents(summary.imssObreroEstimado) - imssLibrosCents), status: mkStatus(summary.imssObreroEstimado, imssLibros) },
    { key: 'NETO', label: 'Neto Pagado vs. Bancos (102)', cuentaRef: '102-01', cfdiAmount: summary.totalNetoPagado, librosAmount: bancosNeto, diferencia: fromCents(toCents(summary.totalNetoPagado) - bancosNetoCents), status: mkStatus(summary.totalNetoPagado, bancosNeto) }
  ];

  const ded53Cents = Math.round(exentoCents * 0.53), ded47Cents = Math.round(exentoCents * 0.47);
  const sbcWarning =
    nominaCfdis.length > 0 && receiptsWithSbc < nominaCfdis.length
      ? `Solo ${receiptsWithSbc} de ${nominaCfdis.length} recibos incluyen SBC ordinario (TipoNomina="O"); verifica el cálculo INFONAVIT.`
      : null;
  const subsidioCap = getSubsidioEmpleoTopeMensual(ejercicio, periodo);
  const subsidioCapCents = toCents(subsidioCap);
  const subsidioAlerts: SubsidioCurpAlert[] = [];
  for (const entry of subsidioByCurp.values()) {
    if (entry.causadoCents > subsidioCapCents) {
      const acum = fromCents(entry.causadoCents);
      const excedente = fromCents(entry.causadoCents - subsidioCapCents);
      subsidioAlerts.push({
        curp: entry.curp,
        rfc: entry.rfc,
        nombre: entry.nombre,
        subsidioCausadoAcumulado: acum,
        topeMensual: subsidioCap,
        excedente,
        alert: `CURP ${entry.curp} (${entry.nombre}): SubsidioCausado acumulado mensual ($${acum.toFixed(2)}) excede tope UMA ${ejercicio} ($${subsidioCap.toFixed(2)}) por $${excedente.toFixed(2)}.`
      });
    }
  }

  return {
    summary, rubros,
    exentosStats: {
      totalGravado: fromCents(gravadoCents), totalExento: fromCents(exentoCents),
      deducible53Pct: fromCents(ded53Cents), deducible47Pct: fromCents(ded47Cents),
      noDeducible47Pct: fromCents(exentoCents - ded53Cents), noDeducible53Pct: fromCents(exentoCents - ded47Cents)
    },
    infonavitEstimate: { umaDiaria, baseSbcCapped: fromCents(sbcBaseCents), infonavit5Pct: fromCents(Math.round(sbcBaseCents * 0.05)), usedXmlSbc: receiptsWithSbc > 0, receiptsWithSbc, totalReceipts: nominaCfdis.length, warning: sbcWarning },
    receipts,
    subsidioAlerts
  };
}
