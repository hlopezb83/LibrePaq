import type { CfdiDocument, CustomInpcEntry, FixedAssetCategory, FixedAssetRecord } from '../types';
import { parseCalendarDate } from '../date-utils';
import {
  computeFixedAssetWithDepreciation,
  evaluateResicoPmInvestmentCap
} from './fixed-assets.engine';
import { toCents } from './invariants-and-math';

const ART34_MAX_RATE_BY_CATEGORY: Record<FixedAssetCategory, number> = {
  EDIFICIOS_5: 5,
  MAQUINARIA_10: 10,
  MOBILIARIO_10: 10,
  TRANSPORTE_25: 25,
  COMPUTO_30: 30
};

export type CustomInpcInput = ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>;

/**
 * UUIDs de CFDIs recibidos (no I0x) ya deducidos al 100% en flujo de efectivo hasta `cutoff`
 * (PUE de ingreso o documentos relacionados en REP). Un activo fijo ligado a uno de estos UUID
 * no debe deducirse otra vez vía depreciación fiscal (Art. 31 LISR).
 */
export function collectXmlDeductedUuids(
  cfdis: readonly CfdiDocument[],
  ejercicio: number,
  cutoff: number
): Set<string> {
  const cfdiByUuid = new Map(
    cfdis.filter((c) => c.statusSat !== 'CANCELADO' && c.uuid).map((c) => [c.uuid.trim().toUpperCase(), c])
  );
  const xmlDeductedUuids = new Set<string>();
  const isNonFixed = (uso?: string | null) => !/^I0/i.test((uso || '').trim());
  for (const c of cfdis) {
    if (c.statusSat === 'CANCELADO' || c.direction !== 'RECIBIDO') continue;
    const cal = parseCalendarDate(c.tipoComprobante === 'P' ? (c.fechaPago || c.fecha) : c.fecha, ejercicio, cutoff);
    if (cal.year > ejercicio || (cal.year === ejercicio && cal.month > cutoff)) continue;
    if (c.tipoComprobante === 'I' && c.metodoPago === 'PUE' && isNonFixed(c.usoCfdi) && c.uuid) {
      xmlDeductedUuids.add(c.uuid.trim().toUpperCase());
    } else if (c.tipoComprobante === 'P') {
      const refs = [...(c.relatedDocs ?? []).map((dr) => dr.idDocumento), ...(c.uuidRelacionado ? [c.uuidRelacionado] : [])];
      for (const raw of refs) {
        const u = (raw || '').trim().toUpperCase();
        if (u && isNonFixed(cfdiByUuid.get(u)?.usoCfdi)) xmlDeductedUuids.add(u);
      }
    }
  }
  return xmlDeductedUuids;
}

/**
 * Calcula la deducción fiscal mensual y acumulada de activos fijos en regímenes
 * de flujo de efectivo (PM RESICO 626 / PF 612), excluyendo activos ya deducidos
 * vía CFDI de gasto (no I0x), incluyendo meses completos previos a `BAJA`,
 * corrigiendo el inicio post-adquisición en `TOTALMENTE_DEPRECIADO` y respetando
 * el INPC manual (`custom_inpc_entries`) capturado por el contador.
 */
export function computeFixedAssetsCashBasisDeductionCents(
  fixedAssets: readonly FixedAssetRecord[] | undefined,
  cfdis: readonly CfdiDocument[],
  ejercicio: number,
  periodo: number,
  customInpcEntries?: CustomInpcInput,
  regimenClave?: string
): {
  depPeriodCents: number;
  depAcumCents: number;
  hasEligibleAssets: boolean;
  resicoPmCapExceeded?: boolean;
  resicoPmCapWarning?: string;
} {
  if (!fixedAssets || fixedAssets.length === 0) {
    return { depPeriodCents: 0, depAcumCents: 0, hasEligibleAssets: false };
  }
  const isResico = regimenClave?.slice(0, 3) === '626';
  const resicoCap = isResico ? evaluateResicoPmInvestmentCap(fixedAssets, ejercicio) : null;
  const cutoff = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const xmlDeductedUuids = collectXmlDeductedUuids(cfdis, ejercicio, cutoff);
  let depPeriodCents = 0, depAcumCents = 0, hasEligibleAssets = false;
  for (const asset of fixedAssets) {
    const assetUuid = (asset.cfdiUuid || '').trim().toUpperCase();
    if (assetUuid && xmlDeductedUuids.has(assetUuid)) continue;
    const acq = parseCalendarDate(asset.fechaAdquisicion || `${ejercicio}-01-01`, ejercicio, 1);
    if (acq.year > ejercicio) continue;
    let assetCutoff = cutoff;
    if (asset.estatus === 'BAJA') {
      if (!asset.fechaBaja) continue;
      const baja = parseCalendarDate(asset.fechaBaja, ejercicio, 1);
      if (baja.year < ejercicio) continue;
      if (baja.year === ejercicio) {
        assetCutoff = Math.min(cutoff, baja.month - 1);
        if (assetCutoff <= 0) continue;
      }
    }
    hasEligibleAssets = true;
    const art34Max = ART34_MAX_RATE_BY_CATEGORY[asset.categoria];
    const effectiveTasa =
      resicoCap?.exceeded && acq.year === ejercicio && art34Max !== undefined
        ? Math.min(asset.tasaAnualPct, art34Max)
        : asset.tasaAnualPct;
    const isTotalDep = asset.estatus === 'TOTALMENTE_DEPRECIADO';
    const totalLife = effectiveTasa > 0 ? Math.ceil((100 / effectiveTasa) * 12) : 0;
    const beforeYear = asset.fechaAdquisicion
      ? Math.max(0, (ejercicio - acq.year) * 12 - acq.month)
      : Math.max(0, Math.floor(asset.mesesDepreciadosPrevios));
    const maxM = isTotalDep
      ? Math.max(0, Math.min(12, Math.min(totalLife, Math.max(0, Math.floor(asset.mesesDepreciadosPrevios || totalLife))) - beforeYear))
      : assetCutoff;
    const startM = isTotalDep && acq.year === ejercicio ? acq.month + 1 : 1;
    for (let idx = 0, extra = 0; idx < maxM; idx += 1) {
      const m = isTotalDep ? startM + idx : idx + 1;
      if (m > 12 || m > assetCutoff) break;
      const calc = computeFixedAssetWithDepreciation(
        { ...asset, tasaAnualPct: effectiveTasa, estatus: 'ACTIVO', mesesDepreciadosPrevios: beforeYear + (isTotalDep ? idx : extra) },
        { ejercicio, periodo: m },
        customInpcEntries
      );
      const fCents = toCents(calc.depreciacionMensualFiscalActualizada);
      if (fCents > 0) {
        depAcumCents += fCents;
        if (m === cutoff) depPeriodCents += fCents;
        if (!isTotalDep) extra += 1;
      }
    }
  }
  return {
    depPeriodCents,
    depAcumCents,
    hasEligibleAssets,
    ...(resicoCap ? { resicoPmCapExceeded: resicoCap.exceeded } : {}),
    ...(resicoCap?.warningMessage ? { resicoPmCapWarning: resicoCap.warningMessage } : {})
  };
}
