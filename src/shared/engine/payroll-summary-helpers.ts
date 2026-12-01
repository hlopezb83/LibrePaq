import type { AccountWithBalance, CfdiDocument, Poliza } from '../types';
import { extractNominaOtrosPagos } from '../cfdi-xml';
import { parseCalendarDate } from '../date-utils';
import { stripXmlAddenda } from '../xml-utils';
import { fromCents, toCents } from './invariants-and-math';

/**
 * Extrae un atributo numérico de XML sin sensibilidad a mayúsculas/minúsculas (ignorando Addenda).
 */
export function extractAttrNumber(xmlRaw: string, attrName: string): number | null {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean) return null;
  const match = new RegExp(`(?:^|[\\s<])${attrName}\\s*=\\s*["']([0-9]+(?:\\.[0-9]+)?)["']`, 'i').exec(clean);
  if (!match?.[1]) return null;
  const val = Number.parseFloat(match[1]);
  return Number.isFinite(val) ? val : null;
}

/**
 * Suma todas las ocurrencias de un atributo numérico en los nodos de Nómina (ignorando Addenda).
 */
export function sumAttrNumber(xmlRaw: string, attrName: string): number | null {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean) return null;
  const re = new RegExp(`(?:^|[\\s<])${attrName}\\s*=\\s*["']([0-9]+(?:\\.[0-9]+)?)["']`, 'gi');
  let sumCents = 0;
  let found = false;
  let match: RegExpExecArray | null;
  while ((match = re.exec(clean)) !== null) {
    if (!match[1]) continue;
    const val = Number.parseFloat(match[1]);
    if (Number.isFinite(val)) {
      found = true;
      sumCents += toCents(val);
    }
  }
  return found ? fromCents(sumCents) : null;
}

/**
 * Extrae el atributo TipoNomina ('O' ordinaria, 'E' extraordinaria) del complemento Nómina 1.2.
 */
export function extractTipoNomina(xmlRaw: string): 'O' | 'E' {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean) return 'O';
  const match = /\bTipoNomina\s*=\s*["']([OE])["']/i.exec(clean);
  return match?.[1]?.toUpperCase() === 'E' ? 'E' : 'O';
}

/**
 * Suma ImporteGravado e ImporteExento de nodos <Percepcion> como respaldo cuando faltan totales.
 */
export function extractPercepcionesSumsFromXml(xmlRaw: string): { gravado: number | null; exento: number | null } {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean || !/Percepcion\b/i.test(clean)) return { gravado: null, exento: null };
  const tagRe = /<(?:[a-z0-9_]+:)?Percepcion\b([^>]*)\/?>/gi;
  let gravadoCents = 0;
  let exentoCents = 0;
  let hasGravado = false;
  let hasExento = false;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(clean)) !== null) {
    const attrs = match[1] ?? '';
    const gMatch = /\bImporteGravado\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (gMatch?.[1]) {
      hasGravado = true;
      gravadoCents += toCents(Number.parseFloat(gMatch[1]));
    }
    const eMatch = /\bImporteExento\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (eMatch?.[1]) {
      hasExento = true;
      exentoCents += toCents(Number.parseFloat(eMatch[1]));
    }
  }
  return {
    gravado: hasGravado ? fromCents(gravadoCents) : null,
    exento: hasExento ? fromCents(exentoCents) : null
  };
}

export function extractImssObreroFromXml(xmlRaw: string): number | null {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean || !/TipoDeduccion/i.test(clean)) return null;
  const tagRe = /<(?:[a-z0-9_]+:)?Deduccion\b([^>]*)\/?>/gi;
  let totalCents = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(clean)) !== null) {
    const attrs = match[1] ?? '';
    if (!/TipoDeduccion\s*=\s*["']001["']/i.test(attrs)) continue;
    const impMatch = /\bImporte\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (impMatch?.[1]) {
      totalCents += toCents(Number.parseFloat(impMatch[1]));
    }
  }
  return fromCents(totalCents);
}

export function extractSubsidioEmpleoDetails(xmlRaw: string): {
  subsidioEfectivo: number;
  subsidioCausado: number;
} {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean) return { subsidioEfectivo: 0, subsidioCausado: 0 };

  let causadoCents = 0;
  const subRe = /<(?:[a-z0-9_]+:)?SubsidioAlEmpleo\b([^>]*)\/?>/gi;
  let subMatch: RegExpExecArray | null;
  while ((subMatch = subRe.exec(clean)) !== null) {
    const attrs = subMatch[1] ?? '';
    const cMatch = /\bSubsidioCausado\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (cMatch?.[1]) causadoCents += toCents(Number.parseFloat(cMatch[1]));
  }

  let efectivo = 0;
  if (/<(?:[a-z0-9_]+:)?Otros?Pagos?\b/i.test(clean)) {
    const otroPagoRe = /<(?:[a-z0-9_]+:)?OtroPago\b([^>]*)\/?>/gi;
    let totalCents = 0;
    let match: RegExpExecArray | null;
    while ((match = otroPagoRe.exec(clean)) !== null) {
      const attrs = match[1] ?? '';
      if (!/TipoOtroPago\s*=\s*["']002["']/i.test(attrs)) continue;
      const impMatch = /\bImporte\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
      if (impMatch?.[1]) totalCents += toCents(Number.parseFloat(impMatch[1]));
    }
    efectivo = fromCents(totalCents);
  } else {
    const otrosPagos = extractNominaOtrosPagos(clean);
    efectivo = otrosPagos > 0 ? otrosPagos : 0;
  }

  return {
    subsidioEfectivo: efectivo,
    subsidioCausado: fromCents(causadoCents)
  };
}

export function extractSubsidioEmpleo(xmlRaw: string): number {
  return extractSubsidioEmpleoDetails(xmlRaw).subsidioEfectivo;
}

export function filterPeriodNominaCfdis(cfdis: readonly CfdiDocument[], ejercicio: number, periodo: number): CfdiDocument[] {
  return cfdis.filter((c) => {
    const effectiveDate = c.fechaPago || c.fecha;
    if (c.statusSat !== 'VIGENTE' || c.tipoComprobante !== 'N' || c.direction !== 'EMITIDO' || !effectiveDate) return false;
    const { year, month } = parseCalendarDate(effectiveDate, 0, 0);
    return year === ejercicio && month === periodo;
  });
}

export const UMA_DIARIA_2024 = 108.57;
export const SUBSIDIO_EMPLEO_TOPE_ENE_2025 = Math.round(UMA_DIARIA_2024 * 30.4 * 0.1182 * 100) / 100;
export const SUBSIDIO_EMPLEO_TOPE_MENSUAL_2025 = 474.65;
export const SUBSIDIO_EMPLEO_INGRESO_MAX_ENE_2025 = 9081.0;
export const SUBSIDIO_EMPLEO_INGRESO_MAX_2025 = 10171.0;
export const SUBSIDIO_EMPLEO_INGRESO_MAX_2026 = 11492.66;

export const UMA_DIARIA_2026 = 117.31;
export const SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026 = Math.round(UMA_DIARIA_2026 * 30.4 * 0.1502 * 100) / 100;
export const SUBSIDIO_EMPLEO_TOPE_ENE_2026 = 536.21;

export function getSubsidioEmpleoTopeMensual(ejercicio = 2026, periodo?: number): number {
  if (ejercicio === 2025) return periodo === 1 ? SUBSIDIO_EMPLEO_TOPE_ENE_2025 : SUBSIDIO_EMPLEO_TOPE_MENSUAL_2025;
  if (ejercicio === 2026 && periodo === 1) return SUBSIDIO_EMPLEO_TOPE_ENE_2026;
  return ejercicio >= 2026 ? SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026 : SUBSIDIO_EMPLEO_TOPE_MENSUAL_2025;
}

export function getSubsidioEmpleoIngresoMaxMensual(ejercicio = 2026, periodo?: number): number {
  if (ejercicio <= 2025) {
    return ejercicio === 2025 && periodo === 1 ? SUBSIDIO_EMPLEO_INGRESO_MAX_ENE_2025 : SUBSIDIO_EMPLEO_INGRESO_MAX_2025;
  }
  return SUBSIDIO_EMPLEO_INGRESO_MAX_2026;
}

export function checkSubsidioCausadoTope2026(
  subsidioCausado: number,
  ejercicio = 2026,
  periodo?: number,
  ingresosGravadosMensuales?: number
): { exceedsCap: boolean; exceedsIncomeLimit: boolean; cap: number; maxIncome: number; alert: string | null } {
  const cap = getSubsidioEmpleoTopeMensual(ejercicio, periodo);
  const maxIncome = getSubsidioEmpleoIngresoMaxMensual(ejercicio, periodo);
  const exceedsCap = toCents(subsidioCausado) > toCents(cap);
  const exceedsIncomeLimit =
    ingresosGravadosMensuales !== undefined &&
    toCents(subsidioCausado) > 0 &&
    toCents(ingresosGravadosMensuales) > toCents(maxIncome);
  const alerts: string[] = [];
  if (exceedsCap) {
    alerts.push(`SubsidioCausado ($${subsidioCausado.toFixed(2)}) excede el tope mensual UMA ${ejercicio} ($${cap.toFixed(2)}).`);
  }
  if (exceedsIncomeLimit) {
    alerts.push(`Ingreso gravado ($${ingresosGravadosMensuales!.toFixed(2)}) excede el límite mensual del Decreto ($${maxIncome.toFixed(2)}) para tener derecho al subsidio.`);
  }
  return {
    exceedsCap: exceedsCap || exceedsIncomeLimit,
    exceedsIncomeLimit,
    cap,
    maxIncome,
    alert: alerts.length > 0 ? alerts.join(' ') : null
  };
}

export function parseNominaCfdiMetrics(cfdi: CfdiDocument) {
  const rate = cfdi.moneda && cfdi.moneda.toUpperCase() !== 'MXN' && cfdi.tipoCambio > 0 ? cfdi.tipoCambio : 1;
  const { subsidioEfectivo, subsidioCausado } = extractSubsidioEmpleoDetails(cfdi.xmlRaw);
  const subsidio = subsidioEfectivo;
  const xmlPercepciones = sumAttrNumber(cfdi.xmlRaw, 'TotalPercepciones');
  const percepciones = xmlPercepciones !== null ? xmlPercepciones : Math.max(0, fromCents(toCents(cfdi.subtotal) - toCents(subsidio)));
  const percepSums = extractPercepcionesSumsFromXml(cfdi.xmlRaw);
  const rawGravado = sumAttrNumber(cfdi.xmlRaw, 'TotalGravado');
  const rawExento = sumAttrNumber(cfdi.xmlRaw, 'TotalExento');
  const exento = rawExento ?? percepSums.exento ?? Math.max(0, fromCents(toCents(percepciones) - toCents(rawGravado ?? percepciones)));
  const gravado = rawGravado ?? percepSums.gravado ?? Math.max(0, fromCents(toCents(percepciones) - toCents(exento)));
  const isrRet = cfdi.isrRetenido > 0 ? cfdi.isrRetenido : (sumAttrNumber(cfdi.xmlRaw, 'TotalImpuestosRetenidos') ?? 0);
  const imssObrero = extractImssObreroFromXml(cfdi.xmlRaw) ?? 0;
  const numDiasPagados = sumAttrNumber(cfdi.xmlRaw, 'NumDiasPagados') ?? 0;
  const sbc = extractAttrNumber(cfdi.xmlRaw, 'SalarioBaseCotApor') ?? 0;
  const tipoNomina = extractTipoNomina(cfdi.xmlRaw);
  const effectiveDate = parseCalendarDate(cfdi.fechaPago || cfdi.fecha, 2026, 1);
  const subsidioAlert = checkSubsidioCausadoTope2026(subsidioCausado, effectiveDate.year, effectiveDate.month, gravado).alert;
  return { rate, subsidio, subsidioEfectivo, subsidioCausado, subsidioAlert, percepciones, gravado, exento, isrRet, imssObrero, numDiasPagados, sbc, tipoNomina };
}

export function sumTrialAccs(accs: readonly AccountWithBalance[], side: 'cargo' | 'abono'): number {
  let cents = 0;
  for (const a of accs) {
    const primary = toCents(side === 'cargo' ? a.periodCharges : a.periodCredits);
    const other = toCents(side === 'cargo' ? a.periodCredits : a.periodCharges);
    cents += primary > 0 || other > 0 ? primary : Math.max(0, toCents(a.finalBalance));
  }
  return cents;
}

const TAX_OR_SUA_PAYMENT_RE =
  /\b(isn|sua|imss|rcv|infonavit|retenid[oa]s?|retenci[oó]n|entero|cuotas?\s+patronal)\b|impuesto\s+sobre\s+n[oó]mina/i;

/**
 * Determina si una póliza corresponde al pago neto de sueldos en bancos,
 * excluyendo enteros/pagos de ISN, ISR retenido o cuotas IMSS/SUA.
 */
export function isPayrollNetoPaymentPoliza(poliza: Poliza, nominaUuids: ReadonlySet<string>): boolean {
  const linkedByUuid =
    (poliza.cfdiUuid && nominaUuids.has(poliza.cfdiUuid.toUpperCase())) ||
    (poliza.cfdiUuids ?? []).some((u) => nominaUuids.has(u.toUpperCase()));
  if (linkedByUuid) return true;

  if (!/n[oó]mina|sueldo|salario/i.test(poliza.concepto)) return false;
  if (TAX_OR_SUA_PAYMENT_RE.test(poliza.concepto)) return false;

  const nonBankCharges = poliza.movements.filter(
    (m) => toCents(m.cargo) > 0 && !m.accountCode.startsWith('101-') && !m.accountCode.startsWith('102-')
  );
  const touchesSalaryOrPayable = nonBankCharges.some(
    (m) => m.accountCode === '601-01-001' || m.accountCode.startsWith('210-')
  );
  const onlyTaxOrSocialSec =
    nonBankCharges.length > 0 &&
    nonBankCharges.every(
      (m) =>
        m.accountCode.startsWith('211-') ||
        m.accountCode.startsWith('213-') ||
        m.accountCode.startsWith('216-') ||
        m.accountCode === '601-01-007' ||
        m.accountCode === '601-01-010' ||
        m.accountCode === '601-01-011'
    );
  return !onlyTaxOrSocialSec || touchesSalaryOrPayable;
}
