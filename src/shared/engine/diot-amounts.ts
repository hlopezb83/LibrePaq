import type { CfdiDocument, ThirdPartyRecord } from '../types';
import type { DiotTipoOperacion } from '../types/fiscal-annual.types';
import { classifyReceivedCfdiArt5, type Art5IvaClassification } from './cash-basis-fiscal.engine';
import { computePago20BasesWithoutBreakdown, type DiotInheritedPago } from './diot-pago-amounts';
import { computeNonCreditableCauses, deductDiotIvaRetenidoProportionally } from './diot-non-creditable.helper';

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
