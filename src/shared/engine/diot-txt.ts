import type { CfdiDocument, ThirdPartyRecord } from '../types';
import type { DiotTipoOperacion } from '../types/fiscal-annual.types';
import { classifyReceivedCfdiArt5, type Art5IvaClassification } from './cash-basis-fiscal.engine';
import {
  computePago20BasesWithoutBreakdown,
  resolveDrPaidMxnForDiot,
  type DiotInheritedPago
} from './diot-pago-amounts';
import {
  computeNonCreditableCauses,
  deductDiotIvaRetenidoProportionally,
  writeNonCreditableCols
} from './diot-non-creditable.helper';
import { validateDiotBatchLines, type DiotBatchValidationWarning } from './diot-validation';
import { summarizeDiotPaidBasesCents, type DiotPaidBasesSummaryCents } from './diot-summary.helper';
import { roundArt20Cff } from './sat-dyp-formatter';

export type DiotTipoTercero = '04' | '05' | '15';
export type { DiotTipoOperacion, DiotInheritedPago, DiotBatchValidationWarning, DiotPaidBasesSummaryCents };
export { computePago20BasesWithoutBreakdown, resolveDrPaidMxnForDiot, validateDiotBatchLines, summarizeDiotPaidBasesCents };

/** RFC genérico nacional que SAT exige en el Campo 3 para el tercero global (tipo 15, operación 87). */
export const DIOT_GLOBAL_RFC = 'XAXX010101000';

export const VALID_DIOT_OPERACIONES: ReadonlySet<DiotTipoOperacion> = new Set([
  '02', '03', '06', '07', '08', '85', '87'
]);

export function normalizeDiotTipoOperacion(
  raw: string | null | undefined,
  tipoTercero: DiotTipoTercero
): DiotTipoOperacion {
  if (tipoTercero === '15') return '87';
  const clean = (raw || '').trim();
  if (clean === '87') return '85';
  return VALID_DIOT_OPERACIONES.has(clean as DiotTipoOperacion) ? (clean as DiotTipoOperacion) : '85';
}

export interface DiotTxtRowInput {
  rfc: string; nombre: string; tipoTercero: DiotTipoTercero; tipoOperacion: DiotTipoOperacion;
  actosPagados16: number; actosPagados8?: number; actosPagados0?: number; actosExentos?: number;
  actosNoObjeto?: number; actosNoObjetoExtranjero?: number; iepsPagado?: number;
  ivaAcreditable16: number; ivaAcreditable8?: number; ivaRetenido: number;
  ivaAcreditableImportacionesTangibles?: number;
  ivaAcreditableImportacionesIntangibles?: number;
  /** Porción de cada IVA acreditable sujeta a proporción (Campos 19/21/23/25/27); el resto va íntegro (18/20/22/24/26). */
  ivaAcreditable16Proporcional?: number; ivaAcreditable8Proporcional?: number;
  ivaAcreditableImportacionesTangiblesProporcional?: number;
  ivaAcreditableImportacionesIntangiblesProporcional?: number;
  idFiscal?: string; pais?: string; nacionalidad?: string; jurisdiccionFiscal?: string;
  regionFronteriza?: 'NORTE' | 'SUR';
  ivaNoAcreditable16?: number; ivaNoAcreditable16Prorrata?: number;
  ivaNoAcreditable16NoRequisitos?: number; ivaNoAcreditable16Exento?: number; ivaNoAcreditable16NoObjeto?: number;
  ivaNoAcreditable8?: number; ivaNoAcreditable8Prorrata?: number;
  ivaNoAcreditable8NoRequisitos?: number; ivaNoAcreditable8Exento?: number; ivaNoAcreditable8NoObjeto?: number;
  ivaNoAcreditableImportacionesTangibles?: number; ivaNoAcreditableImportacionesTangiblesProrrata?: number;
  ivaNoAcreditableImportacionesTangiblesNoRequisitos?: number; ivaNoAcreditableImportacionesTangiblesExento?: number; ivaNoAcreditableImportacionesTangiblesNoObjeto?: number;
  ivaNoAcreditableImportacionesIntangibles?: number; ivaNoAcreditableImportacionesIntangiblesProrrata?: number;
  ivaNoAcreditableImportacionesIntangiblesNoRequisitos?: number; ivaNoAcreditableImportacionesIntangiblesExento?: number; ivaNoAcreditableImportacionesIntangiblesNoObjeto?: number;
  importacionesTangibles16?: number; importacionesIntangibles16?: number; importacionesExentas?: number;
  devolucionesMxn?: number; devoluciones8?: number;
  devolucionesImportacionesTangibles?: number; devolucionesImportacionesIntangibles?: number;
  /** Convención SAT DIOT 2025/2026 campo 54: '01' = Sí manifiesta efectos fiscales. */
  manifestacionEfectos?: string;
}

/**
 * Construye una línea del layout batch oficial SAT DIOT 2025/2026:
 * exactamente 54 campos delimitados por `|` (53 pipes por línea, sin pipes externos).
 */
export function buildDiot54BatchLine(row: DiotTxtRowInput): string {
  const cols = new Array<string>(54).fill('');
  const safeStr = (val: string | undefined) => (val || '').replace(/\|/g, ' ').trim();
  const roundAmt = (val: number | undefined) => {
    const rounded = roundArt20Cff(val || 0);
    return rounded > 0 ? String(rounded) : '';
  };

  cols[0] = row.tipoTercero;
  cols[1] = normalizeDiotTipoOperacion(row.tipoOperacion, row.tipoTercero);

  if (row.tipoTercero === '04') {
    cols[2] = safeStr(row.rfc).toUpperCase();
  } else if (row.tipoTercero === '15') {
    cols[2] = DIOT_GLOBAL_RFC;
  } else if (row.tipoTercero === '05') {
    const cleanRfc = safeStr(row.rfc).toUpperCase();
    const idFiscal =
      safeStr(row.idFiscal) ||
      (cleanRfc && cleanRfc !== 'XEXX010101000' && cleanRfc !== 'XAXX010101000' ? cleanRfc : '');
    const pais = safeStr(row.pais).toUpperCase();
    cols[3] = idFiscal;
    cols[4] = safeStr(row.nombre);
    cols[5] = pais;
    cols[6] = pais === 'ZZZ' ? safeStr(row.jurisdiccionFiscal || row.nacionalidad) : '';
  }

  // Campos de IVA acreditable: íntegro (par) y proporcional (impar siguiente).
  const splitAcred = (total: number | undefined, prop: number | undefined): [string, string] => {
    const t = Math.max(0, total || 0);
    const p = Math.min(t, Math.max(0, prop || 0));
    return [roundAmt(t - p), roundAmt(p)];
  };

  if (row.regionFronteriza === 'SUR') {
    cols[9] = roundAmt(row.actosPagados8);
    cols[10] = roundAmt(row.devoluciones8);
    [cols[19], cols[20]] = splitAcred(row.ivaAcreditable8, row.ivaAcreditable8Proporcional);
    writeNonCreditableCols(cols, 31, {
      prorrata: row.ivaNoAcreditable8Prorrata,
      noRequisitos: row.ivaNoAcreditable8NoRequisitos ?? row.ivaNoAcreditable8,
      exento: row.ivaNoAcreditable8Exento,
      noObjeto: row.ivaNoAcreditable8NoObjeto
    }, roundAmt);
  } else {
    cols[7] = roundAmt(row.actosPagados8);
    cols[8] = roundAmt(row.devoluciones8);
    [cols[17], cols[18]] = splitAcred(row.ivaAcreditable8, row.ivaAcreditable8Proporcional);
    writeNonCreditableCols(cols, 27, {
      prorrata: row.ivaNoAcreditable8Prorrata,
      noRequisitos: row.ivaNoAcreditable8NoRequisitos ?? row.ivaNoAcreditable8,
      exento: row.ivaNoAcreditable8Exento,
      noObjeto: row.ivaNoAcreditable8NoObjeto
    }, roundAmt);
  }

  const op = cols[1] as DiotTipoOperacion;
  cols[11] = roundAmt(row.actosPagados16);
  cols[12] = op === '07' || op === '08' ? '' : roundAmt(row.devolucionesMxn);
  cols[13] = roundAmt(row.importacionesTangibles16);
  cols[14] = roundAmt(row.devolucionesImportacionesTangibles ?? (op === '07' ? row.devolucionesMxn : 0));
  cols[15] = roundAmt(row.importacionesIntangibles16);
  cols[16] = roundAmt(row.devolucionesImportacionesIntangibles ?? (op === '08' ? row.devolucionesMxn : 0));
  [cols[21], cols[22]] = splitAcred(row.ivaAcreditable16, row.ivaAcreditable16Proporcional);
  [cols[23], cols[24]] = splitAcred(
    row.ivaAcreditableImportacionesTangibles, row.ivaAcreditableImportacionesTangiblesProporcional
  );
  [cols[25], cols[26]] = splitAcred(
    row.ivaAcreditableImportacionesIntangibles, row.ivaAcreditableImportacionesIntangiblesProporcional
  );
  writeNonCreditableCols(cols, 35, {
    prorrata: row.ivaNoAcreditable16Prorrata,
    noRequisitos: row.ivaNoAcreditable16NoRequisitos ?? row.ivaNoAcreditable16,
    exento: row.ivaNoAcreditable16Exento,
    noObjeto: row.ivaNoAcreditable16NoObjeto
  }, roundAmt);
  writeNonCreditableCols(cols, 39, {
    prorrata: row.ivaNoAcreditableImportacionesTangiblesProrrata,
    noRequisitos: row.ivaNoAcreditableImportacionesTangiblesNoRequisitos ?? row.ivaNoAcreditableImportacionesTangibles,
    exento: row.ivaNoAcreditableImportacionesTangiblesExento,
    noObjeto: row.ivaNoAcreditableImportacionesTangiblesNoObjeto
  }, roundAmt);
  writeNonCreditableCols(cols, 43, {
    prorrata: row.ivaNoAcreditableImportacionesIntangiblesProrrata,
    noRequisitos: row.ivaNoAcreditableImportacionesIntangiblesNoRequisitos ?? row.ivaNoAcreditableImportacionesIntangibles,
    exento: row.ivaNoAcreditableImportacionesIntangiblesExento,
    noObjeto: row.ivaNoAcreditableImportacionesIntangiblesNoObjeto
  }, roundAmt);
  cols[47] = roundAmt(row.ivaRetenido);
  cols[48] = roundAmt(row.importacionesExentas);
  cols[49] = roundAmt(row.actosExentos);
  cols[50] = roundAmt(row.actosPagados0);
  cols[51] = roundAmt(row.actosNoObjeto);
  cols[52] = roundAmt(row.actosNoObjetoExtranjero);
  cols[53] = row.manifestacionEfectos || '01';
  return cols.join('|');
}

/** Genera el contenido TXT completo del layout DIOT SAT 2025/2026 (54 campos delimitados por `|`). */
export function generateDiotTxt(rows: readonly DiotTxtRowInput[]): string {
  return rows.map((r) => buildDiot54BatchLine(r)).join('\n');
}

export function resolveDiotDocAmounts(
  doc: CfdiDocument,
  thirdParty?: ThirdPartyRecord,
  options?: {
    prorationFactor?: number;
    tipoOperacion?: DiotTipoOperacion;
    isForeign?: boolean;
    inherited?: DiotInheritedPago;
    art5Classification?: Art5IvaClassification;
    cfdiByUuid?: ReadonlyMap<string, CfdiDocument>;
  }
) {
  const concLower = doc.conceptoPrincipal.toLowerCase();
  const tc = doc.moneda && doc.moneda !== 'MXN' && (doc.tipoCambio || 1) > 0 ? doc.tipoCambio || 1 : 1;
  const netBase = Math.max(0, doc.subtotal - (doc.descuento || 0)) * tc;
  const isCreditNote = doc.tipoComprobante === 'E';
  const tb = doc.taxBreakdown as (CfdiDocument['taxBreakdown'] & { baseNoObjeto?: number }) | null | undefined;
  const tbNoObj = tb?.baseNoObjeto ?? 0;
  const inherited = options?.inherited;
  const rawHasBreakdown =
    tb != null && (tb.base16 > 0 || tb.base8 > 0 || tb.base0 > 0 || tb.baseExento > 0 || tbNoObj > 0 || tb.ieps > 0);
  // P0-10: un REP sin impuestos explícitos (fallback sintético) hereda tasa del CFDI PPD original.
  const useInheritedRate =
    doc.tipoComprobante === 'P' && Boolean(tb?.isSyntheticFallback) && (inherited?.rate !== undefined || inherited?.exento === true);
  const hasBreakdown = rawHasBreakdown && !useInheritedRate;
  const inheritDed =
    doc.tipoComprobante === 'P' && inherited?.deductiblePct !== undefined &&
    (doc.deductiblePct === undefined || doc.deductiblePct === 100);
  const dedPct = Math.max(0, Math.min(100, inheritDed ? inherited!.deductiblePct! : doc.deductiblePct ?? thirdParty?.deductiblePct ?? 100));
  const prorationFactor = Math.max(0, Math.min(1, options?.prorationFactor ?? 1));
  const op = options?.tipoOperacion;
  const isTangibleImport = op === '07' || /\b(pedimento|aduana|importaci[oó]n\s+(de\s+)?bienes|despacho\s+aduanal)\b/i.test(concLower);
  const isIntangibleImport = !isTangibleImport && (op === '08' || /\b(importaci[oó]n\s+(de\s+)?servicios|intangibles?\s+extranjero)\b/i.test(concLower));

  let subtotal16 = 0, subtotal8 = 0, baseCero = 0, baseExenta = 0;
  let actosNoObjeto = 0, actosNoObjetoExtranjero = 0, iepsPagado = 0, devolucion16 = 0, devolucion8 = 0;
  let rawIva16 = 0, rawIva8 = 0, totalMxn = doc.total * tc;

  if (doc.tipoComprobante === 'P' && !hasBreakdown) {
    const p20 = computePago20BasesWithoutBreakdown(doc, tc, concLower, thirdParty, inherited);
    const isP20Rate8 = p20.base8 > 0 && p20.base16 === 0;
    subtotal16 = p20.base16; subtotal8 = p20.base8; baseCero = p20.base0; baseExenta = p20.baseExenta;
    rawIva16 = isP20Rate8 ? 0 : p20.ivaMxn; rawIva8 = isP20Rate8 ? p20.ivaMxn : 0;
    totalMxn = p20.paidTotalMxn > 0 ? p20.paidTotalMxn : doc.total * tc;
  } else {
    const isExemptOrZero = doc.ivaTrasladado === 0 && !isCreditNote;
    const rawIvaMxn = doc.ivaTrasladado * tc;
    const inferredRatio = netBase > 0 ? rawIvaMxn / netBase : 0.16;
    const inferredIsRate8 = Math.abs(inferredRatio - 0.08) < 0.015 || (thirdParty?.tasaIvaDefault === 8 && rawIvaMxn > 0 && Math.abs(inferredRatio - 0.16) >= 0.015);
    const objetoImp = tb?.objetoImp ?? (doc as CfdiDocument & { objetoImp?: string }).objetoImp;
    const isObjetoImp01 = objetoImp === '01' && (tb?.iva16 ?? 0) + (tb?.iva8 ?? 0) === 0 && doc.ivaTrasladado === 0;
    const isObjetoImp04 = objetoImp === '04' && (tb?.iva16 ?? 0) + (tb?.iva8 ?? 0) === 0 && doc.ivaTrasladado === 0;
    const reclassify04NoObj =
      hasBreakdown && objetoImp === '04' && tbNoObj > 0 && tb.baseExento === 0 && tb.base16 === 0 && tb.base8 === 0 && tb.base0 === 0;
    const hasForeignTaxedBreakdown = hasBreakdown && (tb.base16 > 0 || tb.base8 > 0);
    const hasExplicitForeignZero =
      hasBreakdown && tb.base0 > 0 && (tb.objetoImp === '02' || (!doc.isForeignNoCfdi && tb.objetoImp !== '01'));
    const isForeignExento =
      concLower.includes('exento') || isObjetoImp04 || (hasBreakdown && tb.baseExento > 0 && tb.base0 === 0);
    const isForeignNoObj =
      Boolean(options?.isForeign) &&
      isExemptOrZero &&
      !isObjetoImp01 &&
      !hasForeignTaxedBreakdown &&
      !isForeignExento &&
      !hasExplicitForeignZero;

    if (!isCreditNote) {
      subtotal16 = hasBreakdown ? tb.base16 * tc : !isExemptOrZero && !inferredIsRate8 ? netBase : 0;
      subtotal8 = hasBreakdown ? tb.base8 * tc : !isExemptOrZero && inferredIsRate8 ? netBase : 0;
      if (isObjetoImp01 || isForeignNoObj) {
        const noObjAmt = hasBreakdown ? (tbNoObj || tb.baseExento || tb.base0 || 0) * tc || netBase : netBase;
        if (options?.isForeign) actosNoObjetoExtranjero += noObjAmt;
        else actosNoObjeto += noObjAmt;
      } else {
        // P1-4: extranjero exento (sin CFDI) viene normalizado como base0; se reclasifica a exento.
        const foreignExentoFromZero =
          Boolean(options?.isForeign || doc.isForeignNoCfdi) && concLower.includes('exento') &&
          hasBreakdown && tb.baseExento === 0 && tb.base0 > 0 && tb.base16 === 0 && tb.base8 === 0;
        baseCero = hasBreakdown
          ? (foreignExentoFromZero ? 0 : tb.base0 * tc)
          : isExemptOrZero && !concLower.includes('exento') && !isObjetoImp04 ? netBase : 0;
        baseExenta = hasBreakdown
          ? (foreignExentoFromZero ? tb.base0 * tc : (tb.baseExento + (reclassify04NoObj ? tbNoObj : 0)) * tc)
          : isExemptOrZero && (concLower.includes('exento') || isObjetoImp04) ? netBase : 0;
        if (hasBreakdown && tbNoObj > 0 && !reclassify04NoObj) {
          if (options?.isForeign) actosNoObjetoExtranjero += tbNoObj * tc;
          else actosNoObjeto += tbNoObj * tc;
        }
      }
      iepsPagado = hasBreakdown ? tb.ieps * tc : 0;
    }

    if (hasBreakdown && tb.iva16 + tb.iva8 > 0) {
      rawIva16 = tb.iva16 * tc; rawIva8 = tb.iva8 * tc;
    } else if (rawIvaMxn > 0) {
      const is8 = hasBreakdown ? tb.base8 > 0 && tb.base16 === 0 : inferredIsRate8;
      if (is8) rawIva8 = rawIvaMxn; else rawIva16 = rawIvaMxn;
    }

    if (isCreditNote) {
      if (isObjetoImp01) {
        const noObjAmt = hasBreakdown ? (tbNoObj || tb.baseExento || tb.base0 || 0) * tc || netBase : netBase;
        if (options?.isForeign) actosNoObjetoExtranjero += noObjAmt; else actosNoObjeto += noObjAmt;
      } else if (hasBreakdown) {
        devolucion16 = tb.base16 * tc; devolucion8 = tb.base8 * tc; baseCero = tb.base0 * tc;
        baseExenta = (tb.baseExento + (reclassify04NoObj ? tbNoObj : 0)) * tc;
        if (tbNoObj > 0 && !reclassify04NoObj) {
          if (options?.isForeign) actosNoObjetoExtranjero += tbNoObj * tc; else actosNoObjeto += tbNoObj * tc;
        }
      } else if (doc.ivaTrasladado > 0) {
        if (inferredIsRate8) devolucion8 = netBase; else devolucion16 = netBase;
      } else if (netBase > 0) {
        if (isObjetoImp04 || concLower.includes('exento')) baseExenta = netBase; else baseCero = netBase;
      }
    }
  }

  let importacionesTangibles16 = 0, importacionesIntangibles16 = 0, importacionesExentas = 0;
  let devolucionImportacionesTangibles = 0, devolucionImportacionesIntangibles = 0;
  if ((isTangibleImport || isIntangibleImport) && doc.isForeignNoCfdi && !isCreditNote && subtotal16 === 0) {
    // P1-4: importación 07/08 de extranjero sin CFDI (sin IVA de pedimento): el valor va a Campos 14/16.
    subtotal16 = baseCero + actosNoObjetoExtranjero + actosNoObjeto;
    baseCero = 0; actosNoObjetoExtranjero = 0; actosNoObjeto = 0;
  }
  if (isTangibleImport) {
    importacionesTangibles16 = subtotal16; subtotal16 = 0; importacionesExentas = baseExenta; baseExenta = 0;
    devolucionImportacionesTangibles = devolucion16; devolucion16 = 0;
  } else if (isIntangibleImport) {
    importacionesIntangibles16 = subtotal16; subtotal16 = 0; importacionesExentas = baseExenta; baseExenta = 0;
    devolucionImportacionesIntangibles = devolucion16; devolucion16 = 0;
  }

  const art5Classification =
    options?.art5Classification ?? classifyReceivedCfdiArt5(doc, prorationFactor < 1, options?.cfdiByUuid, thirdParty);
  const finalObjetoImp = tb?.objetoImp ?? (doc as CfdiDocument & { objetoImp?: string }).objetoImp;
  const isNoObjetoDoc = finalObjetoImp === '01';
  const effIva = deductDiotIvaRetenidoProportionally(rawIva16, rawIva8, (doc.ivaRetenido || 0) * tc);
  const c16 = computeNonCreditableCauses(effIva.iva16, dedPct, prorationFactor, art5Classification, isNoObjetoDoc);
  const c8 = computeNonCreditableCauses(effIva.iva8, dedPct, prorationFactor, art5Classification, isNoObjetoDoc);
  const isImport = isTangibleImport || isIntangibleImport;
  // P0-2 / P0-9: GRAVADO va íntegro (18/20/22/24/26); MIXTO con proporción < 1 va en proporcional (19/21/23/25/27); EXENTO 0% acreditable.
  const useProp = art5Classification === 'MIXTO' && prorationFactor < 1;
  const iva16Mxn = !isImport ? c16.acreditable : 0;
  const ivaTang = isTangibleImport ? c16.acreditable : 0;
  const ivaIntang = isIntangibleImport ? c16.acreditable : 0;
  return {
    art5Classification,
    isCreditNote, subtotal16, subtotal8, importacionesTangibles16, importacionesIntangibles16,
    importacionesExentas, baseCero, baseExenta, actosNoObjeto, actosNoObjetoExtranjero,
    iepsPagado, devolucion16, devolucion8, devolucionImportacionesTangibles, devolucionImportacionesIntangibles,
    iva16Mxn,
    iva8Mxn: c8.acreditable,
    ivaImportacionesTangiblesMxn: ivaTang,
    ivaImportacionesIntangiblesMxn: ivaIntang,
    iva16Proporcional: useProp ? iva16Mxn : 0,
    iva8Proporcional: useProp ? c8.acreditable : 0,
    ivaImportacionesTangiblesProporcional: useProp ? ivaTang : 0,
    ivaImportacionesIntangiblesProporcional: useProp ? ivaIntang : 0,
    ivaNoAcreditable16: !isImport ? c16.noRequisitos : 0,
    ivaNoAcreditable16Prorrata: !isImport ? c16.prorrata : 0,
    ivaNoAcreditable16Exento: !isImport ? c16.exento : 0,
    ivaNoAcreditable16NoObjeto: !isImport ? c16.noObjeto : 0,
    ivaNoAcreditable8: c8.noRequisitos, ivaNoAcreditable8Prorrata: c8.prorrata,
    ivaNoAcreditable8Exento: c8.exento, ivaNoAcreditable8NoObjeto: c8.noObjeto,
    ivaNoAcreditableImportacionesTangibles: isTangibleImport ? c16.noRequisitos : 0,
    ivaNoAcreditableImportacionesTangiblesProrrata: isTangibleImport ? c16.prorrata : 0,
    ivaNoAcreditableImportacionesTangiblesExento: isTangibleImport ? c16.exento : 0,
    ivaNoAcreditableImportacionesTangiblesNoObjeto: isTangibleImport ? c16.noObjeto : 0,
    ivaNoAcreditableImportacionesIntangibles: isIntangibleImport ? c16.noRequisitos : 0,
    ivaNoAcreditableImportacionesIntangiblesProrrata: isIntangibleImport ? c16.prorrata : 0,
    ivaNoAcreditableImportacionesIntangiblesExento: isIntangibleImport ? c16.exento : 0,
    ivaNoAcreditableImportacionesIntangiblesNoObjeto: isIntangibleImport ? c16.noObjeto : 0,
    ivaRetenidoMxn: doc.ivaRetenido * tc, isrRetenidoMxn: doc.isrRetenido * tc, totalMxn
  };
}
