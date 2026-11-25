import type { AccountWithBalance, CfdiDocument, Poliza } from '../types';
import { extractNominaOtrosPagos } from '../cfdi-xml';
import { parseCalendarDate } from '../date-utils';
import { fromCents, toCents } from './invariants-and-math';

/**
 * Extrae un atributo numérico de XML sin sensibilidad a mayúsculas/minúsculas.
 */
export function extractAttrNumber(xmlRaw: string, attrName: string): number | null {
  if (!xmlRaw) return null;
  const match = new RegExp(`(?:^|[\\s<])${attrName}\\s*=\\s*["']([0-9]+(?:\\.[0-9]+)?)["']`, 'i').exec(xmlRaw);
  if (!match?.[1]) return null;
  const val = Number.parseFloat(match[1]);
  return Number.isFinite(val) ? val : null;
}

/**
 * Extrae el atributo TipoNomina ('O' ordinaria, 'E' extraordinaria) del complemento Nómina 1.2.
 */
export function extractTipoNomina(xmlRaw: string): 'O' | 'E' {
  if (!xmlRaw) return 'O';
  const match = /\bTipoNomina\s*=\s*["']([OE])["']/i.exec(xmlRaw);
  return match?.[1]?.toUpperCase() === 'E' ? 'E' : 'O';
}

/**
 * Suma ImporteGravado e ImporteExento de nodos <Percepcion> como respaldo cuando faltan totales.
 */
export function extractPercepcionesSumsFromXml(xmlRaw: string): { gravado: number | null; exento: number | null } {
  if (!xmlRaw || !/Percepcion\b/i.test(xmlRaw)) return { gravado: null, exento: null };
  const tagRe = /<(?:[a-z0-9_]+:)?Percepcion\b([^>]*)\/?>/gi;
  let gravadoCents = 0;
  let exentoCents = 0;
  let hasGravado = false;
  let hasExento = false;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(xmlRaw)) !== null) {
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
  if (!xmlRaw || !/TipoDeduccion/i.test(xmlRaw)) return null;
  const tagRe = /<(?:[a-z0-9_]+:)?Deduccion\b([^>]*)\/?>/gi;
  let totalCents = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(xmlRaw)) !== null) {
    const attrs = match[1] ?? '';
    if (!/TipoDeduccion\s*=\s*["']001["']/i.test(attrs)) continue;
    const impMatch = /\bImporte\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (impMatch?.[1]) {
      totalCents += toCents(Number.parseFloat(impMatch[1]));
    }
  }
  return fromCents(totalCents);
}

export function extractSubsidioEmpleo(xmlRaw: string): number {
  if (!xmlRaw) return 0;
  if (/<(?:[a-z0-9_]+:)?Otros?Pagos?\b/i.test(xmlRaw)) {
    const otroPagoRe = /<(?:[a-z0-9_]+:)?OtroPago\b([^>]*)\/?>/gi;
    let totalCents = 0;
    let match: RegExpExecArray | null;
    while ((match = otroPagoRe.exec(xmlRaw)) !== null) {
      const attrs = match[1] ?? '';
      if (!/TipoOtroPago\s*=\s*["']002["']/i.test(attrs)) continue;
      const impMatch = /\bImporte\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
      if (impMatch?.[1]) totalCents += toCents(Number.parseFloat(impMatch[1]));
    }
    return fromCents(totalCents);
  }
  const otrosPagos = extractNominaOtrosPagos(xmlRaw);
  return otrosPagos > 0 ? otrosPagos : 0;
}

export function filterPeriodNominaCfdis(cfdis: readonly CfdiDocument[], ejercicio: number, periodo: number): CfdiDocument[] {
  return cfdis.filter((c) => {
    const effectiveDate = c.fechaPago || c.fecha;
    if (c.statusSat !== 'VIGENTE' || c.tipoComprobante !== 'N' || c.direction !== 'EMITIDO' || !effectiveDate) return false;
    const { year, month } = parseCalendarDate(effectiveDate, 0, 0);
    return year === ejercicio && month === periodo;
  });
}

export function parseNominaCfdiMetrics(cfdi: CfdiDocument) {
  const rate = cfdi.moneda && cfdi.moneda.toUpperCase() !== 'MXN' && cfdi.tipoCambio > 0 ? cfdi.tipoCambio : 1;
  const subsidio = extractSubsidioEmpleo(cfdi.xmlRaw);
  const xmlPercepciones = extractAttrNumber(cfdi.xmlRaw, 'TotalPercepciones');
  const percepciones = xmlPercepciones !== null ? xmlPercepciones : Math.max(0, fromCents(toCents(cfdi.subtotal) - toCents(subsidio)));
  const percepSums = extractPercepcionesSumsFromXml(cfdi.xmlRaw);
  const rawGravado = extractAttrNumber(cfdi.xmlRaw, 'TotalGravado');
  const rawExento = extractAttrNumber(cfdi.xmlRaw, 'TotalExento');
  const exento = rawExento ?? percepSums.exento ?? Math.max(0, fromCents(toCents(percepciones) - toCents(rawGravado ?? percepciones)));
  const gravado = rawGravado ?? percepSums.gravado ?? Math.max(0, fromCents(toCents(percepciones) - toCents(exento)));
  const isrRet = cfdi.isrRetenido > 0 ? cfdi.isrRetenido : (extractAttrNumber(cfdi.xmlRaw, 'TotalImpuestosRetenidos') ?? 0);
  const imssObrero = extractImssObreroFromXml(cfdi.xmlRaw) ?? 0;
  const numDiasPagados = extractAttrNumber(cfdi.xmlRaw, 'NumDiasPagados') ?? 0;
  const sbc = extractAttrNumber(cfdi.xmlRaw, 'SalarioBaseCotApor') ?? 0;
  const tipoNomina = extractTipoNomina(cfdi.xmlRaw);
  return { rate, subsidio, percepciones, gravado, exento, isrRet, imssObrero, numDiasPagados, sbc, tipoNomina };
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
