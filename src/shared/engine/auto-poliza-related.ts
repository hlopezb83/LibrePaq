import { readRelated } from './cfdi-json';
import type { CfdiDocument, CfdiRelatedDoc, CfdiRelatedDocMeta } from '../types';
import { stripXmlAddenda } from '../xml-utils';
import { clampDeductiblePct } from './auto-poliza-deductible';
import type { AutoPolizaOverrides } from './auto-poliza-types';
import { resolveDrMxnAmounts } from './rep-valuation';
export { type ComputedRepDocEntry, type ComputedRepBreakdown, resolveDrMxnAmounts, computeRepDocBreakdown } from './rep-valuation';

export interface RelatedCfdiDbRowLike {
  uuid?: string | null; status_sat?: string | null; moneda?: string | null; tipo_cambio?: number | null;
  metodo_pago?: string | null; subtotal?: number | null; descuento?: number | null; iva_trasladado?: number | null;
  isr_retenido?: number | null; iva_retenido?: number | null; total?: number | null; concepto_principal?: string | null;
  clave_prod_serv?: string | null; emisor_nombre?: string | null; uso_cfdi?: string | null;
  deductible_pct?: number | null; xml_raw?: string | null; tipo_comprobante?: string | null;
  uuid_relacionado?: string | null; related_docs?: string | CfdiRelatedDoc[] | null;
}

export type RelatedDocMetaWithSat = CfdiRelatedDocMeta & { statusSat?: string; saldoInsolutoMxn?: number };

function computeAppliedMxnByUuid(appliedRows?: ReadonlyArray<RelatedCfdiDbRowLike>): Record<string, number> {
  const acc: Record<string, number> = {};
  if (!appliedRows?.length) return acc;
  for (const r of appliedRows) {
    if (String(r.status_sat ?? '').toUpperCase() === 'CANCELADO') continue;
    const tipo = String(r.tipo_comprobante ?? '').toUpperCase();
    if (tipo !== 'P' && tipo !== 'E') continue;
    const cur = String(r.moneda ?? 'MXN').toUpperCase();
    const tc = Number(r.tipo_cambio ?? 0);
    const fx = cur !== 'MXN' && tc > 0 ? tc : 1;
    const docs = readRelated(r.related_docs, r) ?? [];
    if (docs.length > 0) {
      for (const dr of docs) {
        const u = String(dr.idDocumento ?? '').trim().toUpperCase();
        if (!u) continue;
        const amt = dr.impPagado > 0 ? resolveDrMxnAmounts(dr, cur, tc > 0 ? tc : 1).payMxnCents / 100 : (tipo === 'E' && docs.length === 1 ? Number(r.total ?? 0) * fx : 0);
        acc[u] = (acc[u] ?? 0) + amt;
      }
    } else if (r.uuid_relacionado) {
      const u = String(r.uuid_relacionado).trim().toUpperCase();
      if (u) acc[u] = (acc[u] ?? 0) + Number(r.total ?? 0) * fx;
    }
  }
  return acc;
}

export function extractRegimenEmisorFromXml(xmlRaw?: string | null): string | undefined {
  if (!xmlRaw) return undefined;
  const clean = stripXmlAddenda(xmlRaw);
  const m = /<(?:[A-Za-z_][\w.-]*:)?Emisor\b[^>]*\bRegimenFiscal\s*=\s*["']([^"']+)["']/i.exec(clean);
  return m?.[1]?.trim() || undefined;
}

export function buildRelatedCfdiOverridesFromRows(
  relRows: ReadonlyArray<RelatedCfdiDbRowLike>,
  tipoComprobante: CfdiDocument['tipoComprobante'],
  requestedUuidCount = relRows.length,
  appliedRows?: ReadonlyArray<RelatedCfdiDbRowLike>
): Partial<AutoPolizaOverrides> & {
  relatedStatusSat?: string;
  relatedDocsMetaByUuid?: Readonly<Record<string, RelatedDocMetaWithSat>>;
} {
  const appliedByUuid = computeAppliedMxnByUuid(appliedRows);
  const tcMap: Record<string, number> = {};
  const metaMap: Record<string, RelatedDocMetaWithSat> = {};
  let singleForeignTc: number | undefined, foreignCount = 0, relatedIsPpd: boolean | undefined;
  let relatedPpdIsrRetenido = 0, relatedPpdIvaRetenido = 0, relatedPpdTotal = 0;
  let singleDeductiblePct: number | undefined, deductibleRowsCount = 0;

  for (const r of relRows) {
    const key = String(r.uuid ?? '').trim().toUpperCase();
    if (!key) continue;
    const cur = String(r.moneda ?? 'MXN').toUpperCase();
    const tc = Number(r.tipo_cambio ?? 0);
    const fx = cur !== 'MXN' && tc > 0 ? tc : 1;
    if (cur !== 'MXN' && tc > 0) {
      tcMap[key] = tc;
      foreignCount += 1;
      singleForeignTc = tc;
    }
    const subtotalMxn = Number((((Number(r.subtotal ?? 0) - Number(r.descuento ?? 0)) || 0) * fx).toFixed(2));
    const ivaTrasladadoMxn = Number((Number(r.iva_trasladado ?? 0) * fx).toFixed(2));
    const isrRetenidoMxn = Number((Number(r.isr_retenido ?? 0) * fx).toFixed(2));
    const ivaRetenidoMxn = Number((Number(r.iva_retenido ?? 0) * fx).toFixed(2));
    const totalMxn = Number((Number(r.total ?? 0) * fx).toFixed(2));
    const saldoInsolutoMxn = Number(Math.max(0, totalMxn - (appliedByUuid[key] ?? 0)).toFixed(2));
    const regimenEmisor = extractRegimenEmisorFromXml(r.xml_raw);
    const hasDedPct = r.deductible_pct !== undefined && r.deductible_pct !== null && Number.isFinite(Number(r.deductible_pct));
    const rowDedPct = hasDedPct ? clampDeductiblePct(Number(r.deductible_pct)) : undefined;
    if (rowDedPct !== undefined) {
      deductibleRowsCount += 1;
      singleDeductiblePct = rowDedPct;
    }

    metaMap[key] = {
      moneda: cur,
      ...(r.status_sat ? { statusSat: String(r.status_sat).toUpperCase() } : { statusSat: undefined }),
      ...(cur !== 'MXN' && tc > 0 ? { tipoCambio: tc } : {}),
      ...(r.concepto_principal ? { conceptoPrincipal: String(r.concepto_principal) } : {}),
      ...(r.clave_prod_serv ? { claveProdServ: String(r.clave_prod_serv) } : {}),
      ...(regimenEmisor ? { regimenEmisor } : {}),
      ...(r.emisor_nombre ? { emisorNombre: String(r.emisor_nombre) } : {}),
      ...(r.uso_cfdi ? { usoCfdi: String(r.uso_cfdi) } : {}),
      ...(rowDedPct !== undefined ? { deductiblePct: rowDedPct } : {}),
      subtotalMxn, ivaTrasladadoMxn, totalMxn, saldoInsolutoMxn, isrRetenidoMxn, ivaRetenidoMxn
    };

    if (String(r.metodo_pago ?? '').toUpperCase() === 'PPD') {
      relatedIsPpd = true;
      if (tipoComprobante === 'P') {
        relatedPpdIsrRetenido += isrRetenidoMxn;
        relatedPpdIvaRetenido += ivaRetenidoMxn;
        relatedPpdTotal += totalMxn;
      }
    }
  }

  const anyCancelled = relRows.length > 0 && relRows.some((r) => String(r.status_sat ?? '').toUpperCase() === 'CANCELADO');
  const allowScalarTc = requestedUuidCount <= 1 && foreignCount === 1 && singleForeignTc !== undefined;
  const allowScalarDeductible = (tipoComprobante === 'P' || tipoComprobante === 'E') && requestedUuidCount <= 1 && deductibleRowsCount === 1 && singleDeductiblePct !== undefined;
  return {
    ...(allowScalarTc ? { relatedOriginalTipoCambio: singleForeignTc } : {}),
    ...(allowScalarDeductible ? { deductiblePct: singleDeductiblePct } : {}),
    ...(Object.keys(tcMap).length > 0 ? { relatedOriginalTipoCambioByUuid: tcMap } : {}),
    ...(Object.keys(metaMap).length > 0 ? { relatedDocsMetaByUuid: metaMap } : {}),
    ...(relatedIsPpd !== undefined ? { relatedIsPpd } : {}),
    ...(relatedPpdIsrRetenido > 0 ? { relatedPpdIsrRetenido: Number(relatedPpdIsrRetenido.toFixed(2)) } : {}),
    ...(relatedPpdIvaRetenido > 0 ? { relatedPpdIvaRetenido: Number(relatedPpdIvaRetenido.toFixed(2)) } : {}),
    ...(relatedPpdTotal > 0 ? { relatedPpdTotal: Number(relatedPpdTotal.toFixed(2)) } : {}),
    ...(anyCancelled ? { relatedStatusSat: 'CANCELADO' } : {})
  };
}
