import type { CfdiDocument, FiscalWorkpaperResponse, ThirdPartyRecord } from '../types';
import type { AccountingRuleRecord } from '../types/accounting-rules.types';
import { extractNominaOtrosPagos } from '../cfdi-xml';
import { stripXmlAddenda } from '../xml-utils';
import { resolveDrPaidMxnForDiot } from './diot-pago-amounts';
import { fromCents, sumCents, toCents } from './invariants-and-math';
import { extractPercepcionesSumsFromXml, sumAttrNumber } from './payroll-summary-helpers';

/**
 * Extrae el Subsidio al Empleo (crédito fiscal no deducible) de un CFDI de Nómina 1.2.
 * Cuando existen nodos <OtroPago>, suma únicamente TipoOtroPago="002"; sin nodos, usa TotalOtrosPagos.
 */
export function extractNominaSubsidioCents(xmlRaw: string, tc: number): number {
  const clean = stripXmlAddenda(xmlRaw || '');
  if (!clean) return 0;
  if (/<(?:[a-z0-9_]+:)?OtroPago\b/i.test(clean)) {
    const otroRe = /<(?:[a-z0-9_]+:)?OtroPago\b([^>]*)\/?>/gi;
    let totalCents = 0;
    let m: RegExpExecArray | null;
    while ((m = otroRe.exec(clean)) !== null) {
      const attrs = m[1] ?? '';
      if (!/TipoOtroPago=["']002["']/i.test(attrs)) continue;
      const imp = Number.parseFloat(/Importe=["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs)?.[1] ?? '0') || 0;
      if (imp > 0) totalCents += Math.round(toCents(imp) * tc);
    }
    return totalCents;
  }
  const otrosPagos = extractNominaOtrosPagos(clean);
  return otrosPagos > 0 ? Math.round(toCents(otrosPagos) * tc) : 0;
}

/**
 * Deducción fiscal de nómina (Art. 28 fracc. XXX LISR):
 * - Con XML estructurado (`TotalGravado`/`TotalExento`, `<Percepcion>` o `TotalPercepciones`),
 *   aplica `TotalGravado + TotalExento * 0.53`, excluyendo cualquier `OtroPago` (002 o != 002).
 * - Sin XML estructurado, conserva el fallback `subtotal - subsidio(002)`.
 */
export function computeNominaDeductibleCents(doc: CfdiDocument, tc: number): number {
  const clean = stripXmlAddenda(doc.xmlRaw || '');
  const rawGravado = clean ? sumAttrNumber(clean, 'TotalGravado') : null;
  const rawExento = clean ? sumAttrNumber(clean, 'TotalExento') : null;
  const rawPercep = clean ? sumAttrNumber(clean, 'TotalPercepciones') : null;
  const percepSums = clean ? extractPercepcionesSumsFromXml(clean) : { gravado: null, exento: null };
  const hasStructured =
    rawGravado !== null || rawExento !== null || rawPercep !== null || percepSums.gravado !== null || percepSums.exento !== null;

  if (!hasStructured) {
    const rawNominaCents = Math.max(0, toCents((doc.subtotal > 0 ? doc.subtotal : doc.total) * tc));
    const subsidioNominaCents = Math.min(rawNominaCents, extractNominaSubsidioCents(doc.xmlRaw, tc));
    return Math.max(0, rawNominaCents - subsidioNominaCents);
  }

  let gravado = 0;
  let exento = 0;
  if (rawGravado !== null || rawExento !== null) {
    if (rawGravado !== null && rawExento !== null) {
      gravado = rawGravado;
      exento = rawExento;
    } else if (rawGravado !== null) {
      gravado = rawGravado;
      exento = rawPercep !== null ? Math.max(0, fromCents(toCents(rawPercep) - toCents(rawGravado))) : (percepSums.exento ?? 0);
    } else {
      exento = rawExento!;
      gravado = rawPercep !== null ? Math.max(0, fromCents(toCents(rawPercep) - toCents(exento))) : (percepSums.gravado ?? 0);
    }
  } else if (percepSums.gravado !== null || percepSums.exento !== null) {
    gravado = percepSums.gravado ?? (rawPercep !== null ? Math.max(0, fromCents(toCents(rawPercep) - toCents(percepSums.exento ?? 0))) : 0);
    exento = percepSums.exento ?? (rawPercep !== null ? Math.max(0, fromCents(toCents(rawPercep) - toCents(gravado))) : 0);
  } else {
    gravado = rawPercep ?? 0;
  }

  const gravadoCents = Math.max(0, toCents(gravado * tc));
  const exentoCents = Math.max(0, toCents(exento * tc));
  return gravadoCents + Math.round(exentoCents * 0.53);
}

export function buildEfos69bWarning(
  c: CfdiDocument,
  severity: 'DEFINITIVO' | 'PRESUNTO',
  rfc: string
): { uuid: string; rfc: string; severity: 'DEFINITIVO' | 'PRESUNTO'; fecha: string; total: number; message: string } {
  return {
    uuid: c.uuid,
    rfc,
    severity,
    fecha: c.fecha,
    total: c.total,
    message:
      severity === 'DEFINITIVO'
        ? `EFOS DEFINITIVO (Art. 69-B CFF): RFC ${rfc} en CFDI ${c.uuid}. Requiere respaldo documental de materialidad para sostener deducción ISR e IVA acreditable.`
        : `EFOS PRESUNTO (Art. 69-B CFF): RFC ${rfc} en CFDI ${c.uuid}. En proceso de desvirtuación; documenta materialidad y revisa publicación en DOF/SAT.`
  };
}

export function resolveRecibidoDeductiblePct(
  doc: CfdiDocument,
  rules?: readonly AccountingRuleRecord[],
  thirdPartyByRfc?: ReadonlyMap<string, ThirdPartyRecord>
): number {
  if (doc.deductiblePct !== undefined && Number.isFinite(Number(doc.deductiblePct))) {
    return Math.max(0, Math.min(100, Number(doc.deductiblePct)));
  }
  if (rules && rules.length > 0) {
    const rfc = doc.emisorRfc.trim().toUpperCase();
    const clave = (doc.claveProdServ || '').trim();
    const uso = (doc.usoCfdi || '').trim().toUpperCase();
    const sorted = [...rules]
      .filter((r) => r.direction === 'RECIBIDO')
      .sort((a, b) => a.priority - b.priority);
    for (const r of sorted) {
      if (r.matchRfc && r.matchRfc.trim().toUpperCase() !== rfc) continue;
      if (r.matchClaveProdServ && r.matchClaveProdServ.trim() !== clave) continue;
      if (r.matchUsoCfdi && r.matchUsoCfdi.trim().toUpperCase() !== uso) continue;
      return Math.max(0, Math.min(100, Number(r.deductiblePct ?? 100)));
    }
  }
  const tp = thirdPartyByRfc?.get(doc.emisorRfc.trim().toUpperCase()) as
    | (ThirdPartyRecord & { deductiblePct?: number })
    | undefined;
  if (tp?.deductiblePct !== undefined && Number.isFinite(Number(tp.deductiblePct))) {
    return Math.max(0, Math.min(100, Number(tp.deductiblePct)));
  }
  return 100;
}

export function getCfdiExchangeRate(doc: CfdiDocument): number {
  return doc.moneda && doc.moneda.toUpperCase() !== 'MXN' && (doc.tipoCambio || 1) > 0
    ? doc.tipoCambio
    : 1;
}

export function resolveRepBaseCents(doc: CfdiDocument, tc: number): number {
  const tb = doc.taxBreakdown as (CfdiDocument['taxBreakdown'] & { baseNoObjeto?: number }) | undefined;
  if (tb) {
    const tbSum = tb.base16 + tb.base8 + tb.base0 + tb.baseExento + (tb.baseNoObjeto ?? 0);
    if (tbSum > 0) return toCents(tbSum * tc);
  }
  const drPaidMxnCents =
    doc.relatedDocs && doc.relatedDocs.length > 0
      ? sumCents(doc.relatedDocs.map((dr) => resolveDrPaidMxnForDiot(dr, doc, tc)))
      : 0;
  const grossPaidCents = drPaidMxnCents > 0 ? drPaidMxnCents : toCents(doc.total * tc);
  // El monto pagado/total viene neto de retenciones (ISR/IVA): se reconstruye el bruto antes de retener
  // para que la base no quede subestimada (Ronda 16 · P2-02).
  const retentionsCents = toCents(Math.max(0, doc.isrRetenido ?? 0) * tc) + toCents(Math.max(0, doc.ivaRetenido ?? 0) * tc);
  const grossBeforeRetCents = grossPaidCents + retentionsCents;
  if (doc.subtotal > 0 && toCents(doc.subtotal * tc) <= grossBeforeRetCents) {
    return toCents(doc.subtotal * tc);
  }
  return Math.max(0, grossBeforeRetCents - toCents(doc.ivaTrasladado * tc));
}

export function resolveNonFixedAssetBaseCents(
  doc: CfdiDocument,
  baseCents: number,
  cfdiByUuid: ReadonlyMap<string, CfdiDocument>
): number {
  const isFixedAssetUso = (uso?: string | null) => /^I0/i.test((uso || '').trim());
  if (isFixedAssetUso(doc.usoCfdi)) return 0;

  if (doc.tipoComprobante === 'P' || doc.tipoComprobante === 'E') {
    if (doc.relatedDocs && doc.relatedDocs.length > 0) {
      let totalWeight = 0;
      let nonFixedAssetWeight = 0;
      for (const dr of doc.relatedDocs) {
        const w =
          dr.equivalenciaDr && dr.equivalenciaDr > 0
            ? Math.max(0, dr.impPagado / dr.equivalenciaDr)
            : Math.max(0, dr.impPagado);
        totalWeight += w;
        const orig = cfdiByUuid.get((dr.idDocumento || '').trim().toUpperCase());
        if (!orig || !isFixedAssetUso(orig.usoCfdi)) {
          nonFixedAssetWeight += w;
        }
      }
      if (totalWeight > 0) {
        if (nonFixedAssetWeight <= 0) return 0;
        if (nonFixedAssetWeight >= totalWeight) return baseCents;
        return Math.round((baseCents * nonFixedAssetWeight) / totalWeight);
      }
    }
    if (doc.uuidRelacionado) {
      const orig = cfdiByUuid.get(doc.uuidRelacionado.trim().toUpperCase());
      if (orig && isFixedAssetUso(orig.usoCfdi)) return 0;
    }
  }
  return baseCents;
}

export function extractBreakdownCents(doc: CfdiDocument, baseCents: number, tc: number) {
  const tb = doc.taxBreakdown as (CfdiDocument['taxBreakdown'] & { baseNoObjeto?: number }) | undefined;
  const tbBaseNoObj = tb?.baseNoObjeto ?? 0;
  const objetoImp = tb?.objetoImp ?? (doc as CfdiDocument & { objetoImp?: string }).objetoImp;
  const hasTb =
    tb &&
    (tb.base16 > 0 || tb.base8 > 0 || tb.base0 > 0 || tb.baseExento > 0 || tbBaseNoObj > 0 || tb.ieps > 0 || tb.iva16 > 0 || tb.iva8 > 0);
  if (hasTb) {
    const isObj04NoObj =
      objetoImp === '04' &&
      tbBaseNoObj > 0 &&
      tb.baseExento === 0 &&
      tb.base16 === 0 &&
      tb.base8 === 0 &&
      tb.base0 === 0;
    return {
      b16: toCents(tb.base16 * tc), i16: toCents(tb.iva16 * tc),
      b8: toCents(tb.base8 * tc), i8: toCents(tb.iva8 * tc),
      b0: toCents(tb.base0 * tc),
      bEx: toCents((tb.baseExento + (isObj04NoObj ? tbBaseNoObj : 0)) * tc),
      bNoObj: isObj04NoObj ? 0 : toCents(tbBaseNoObj * tc),
      ieps: toCents(tb.ieps * tc)
    };
  }
  const ivaCents = toCents(doc.ivaTrasladado * tc);
  if (ivaCents > 0) {
    const is8 = Math.abs((baseCents > 0 ? ivaCents / baseCents : 0.16) - 0.08) < 0.015;
    return is8
      ? { b16: 0, i16: 0, b8: baseCents, i8: ivaCents, b0: 0, bEx: 0, bNoObj: 0, ieps: 0 }
      : { b16: baseCents, i16: ivaCents, b8: 0, i8: 0, b0: 0, bEx: 0, bNoObj: 0, ieps: 0 };
  }
  if (objetoImp === '01') {
    return { b16: 0, i16: 0, b8: 0, i8: 0, b0: 0, bEx: 0, bNoObj: baseCents, ieps: 0 };
  }
  const isEx = objetoImp === '04' || objetoImp === '03' || doc.conceptoPrincipal.toLowerCase().includes('exento');
  return { b16: 0, i16: 0, b8: 0, i8: 0, b0: isEx ? 0 : baseCents, bEx: isEx ? baseCents : 0, bNoObj: 0, ieps: 0 };
}

export function buildResicoAlert(
  esResico: boolean,
  isPersonaFisica: boolean,
  accumulatedRevenueMxn: number
): NonNullable<FiscalWorkpaperResponse['resicoThresholdAlert']> {
  const thresholdMxn = esResico ? (isPersonaFisica ? 3_500_000 : 35_000_000) : 0;
  const utilizationPct =
    esResico && thresholdMxn > 0 ? Number(((accumulatedRevenueMxn / thresholdMxn) * 100).toFixed(2)) : 0;
  const status = !esResico
    ? 'OK'
    : utilizationPct >= 100
      ? 'EXCEEDED'
      : utilizationPct >= 95
        ? 'CRITICAL_95'
        : utilizationPct >= 80
          ? 'WARNING_80'
          : 'OK';
  const labels = {
    OK: esResico ? 'Dentro del límite anual RESICO' : 'No aplica (Régimen distinto a RESICO)',
    WARNING_80: 'Precaución: >=80% del límite anual RESICO',
    CRITICAL_95: 'Alerta crítica: >=95% del límite anual RESICO',
    EXCEEDED: 'Límite anual RESICO excedido (>=100%)'
  } as const;
  return { applies: esResico, thresholdMxn, accumulatedRevenueMxn, utilizationPct, status, label: labels[status] };
}

/** CR-03 (Art. 5-IV LIVA): descuenta proporcionalmente el IVA retenido (no acreditable hasta su entero) del IVA 16%/8%. */
export function deductIvaRetenidoFromBreakdownCents(
  i16Cents: number,
  i8Cents: number,
  ivaRetenidoCents: number
): { i16: number; i8: number } {
  const rawSum = i16Cents + i8Cents;
  const ret = Math.min(rawSum, Math.max(0, ivaRetenidoCents));
  if (ret <= 0 || rawSum <= 0) return { i16: i16Cents, i8: i8Cents };
  const ret16 = i8Cents === 0 ? ret : i16Cents === 0 ? 0 : Math.round((ret * i16Cents) / rawSum);
  const ret8 = ret - ret16;
  return { i16: Math.max(0, i16Cents - ret16), i8: Math.max(0, i8Cents - ret8) };
}
