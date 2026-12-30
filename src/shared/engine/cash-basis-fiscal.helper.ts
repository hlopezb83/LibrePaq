import type { CfdiDocument, FiscalWorkpaperResponse } from '../types';
import { resolveDrPaidMxnForDiot } from './diot-pago-amounts';
import { sumCents, toCents } from './invariants-and-math';
export { extractNominaSubsidioCents, computeNominaDeductibleCents, buildEfos69bWarning, resolveRecibidoDeductiblePct } from './cash-basis-deductions';

export function getCfdiExchangeRate(doc: CfdiDocument): number {
  return doc.moneda && doc.moneda.toUpperCase() !== 'MXN' && (doc.tipoCambio || 1) > 0
    ? doc.tipoCambio
    : 1;
}

export function taxBreakdownBaseCents({ taxBreakdown: tb }: CfdiDocument, tc: number): number | null {
  if (!tb) return null;
  const total = tb.base16 + tb.base8 + tb.base0 + tb.baseExento + (tb.baseNoObjeto ?? 0);
  return total > 0 ? toCents(total * tc) : null;
}

export function resolveRepBaseCents(doc: CfdiDocument, tc: number): number {
  const base = taxBreakdownBaseCents(doc, tc);
  if (base !== null) return base;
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
