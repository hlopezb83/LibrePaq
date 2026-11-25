import type { CfdiDocument, Poliza } from '../types';
import { parseDocYearMonth } from './three-way-tieout.helpers';

export interface CfdiPeriodMismatch {
  uuid: string;
  cfdiId: string;
  polizaId: string;
  polizaFolio: string;
  cfdiEjercicio: number;
  cfdiPeriodo: number;
  polizaEjercicio: number;
  polizaPeriodo: number;
}

/**
 * Detecta CFDIs vigentes cuya fecha efectiva (fecha de pago para REP) cae en un periodo distinto
 * al de la póliza que los contabiliza, cuando alguno de los dos coincide con el periodo evaluado.
 */
export function detectCfdiPeriodMismatch(
  cfdis: readonly CfdiDocument[],
  polizas: readonly Poliza[],
  ejercicio: number,
  periodo: number
): CfdiPeriodMismatch[] {
  const targetIdx = ejercicio * 12 + Math.min(12, Math.max(1, periodo));
  const polById = new Map<string, Poliza>();
  const polByUuid = new Map<string, Poliza>();
  for (const p of polizas) {
    if (p.periodo < 1 || p.periodo > 12) continue;
    polById.set(p.id, p);
    for (const u of [p.cfdiUuid, ...(p.cfdiUuids ?? [])]) {
      const clean = (u || '').trim().toUpperCase();
      if (clean && !polByUuid.has(clean)) polByUuid.set(clean, p);
    }
  }

  const seen = new Set<string>();
  const list: CfdiPeriodMismatch[] = [];
  for (const doc of cfdis) {
    if (doc.statusSat === 'CANCELADO' || doc.tipoComprobante === 'T' || doc.tipoComprobante === 'N') continue;
    const upper = (doc.uuid || '').trim().toUpperCase();
    const pol = (doc.polizaId ? polById.get(doc.polizaId) : undefined) ?? (upper ? polByUuid.get(upper) : undefined);
    if (!pol) continue;
    const ym = parseDocYearMonth(doc.tipoComprobante === 'P' ? doc.fechaPago || doc.fecha : doc.fecha);
    if (!ym) continue;
    const cfdiIdx = ym.year * 12 + ym.month;
    const polIdx = pol.ejercicio * 12 + pol.periodo;
    if (cfdiIdx === polIdx || (cfdiIdx !== targetIdx && polIdx !== targetIdx)) continue;
    const key = upper || doc.id;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      uuid: doc.uuid,
      cfdiId: doc.id,
      polizaId: pol.id,
      polizaFolio: `${pol.tipo}-${pol.folio}`,
      cfdiEjercicio: ym.year,
      cfdiPeriodo: ym.month,
      polizaEjercicio: pol.ejercicio,
      polizaPeriodo: pol.periodo
    });
  }
  return list;
}
