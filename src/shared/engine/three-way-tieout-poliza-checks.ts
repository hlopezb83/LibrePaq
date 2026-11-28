import type { CfdiDocument, Poliza, ThirdPartyRecord } from '../types';
import { checkCfdi69BBlock } from './efos-69b-block';

export interface CancelledCfdiWithLivePoliza {
  uuid: string;
  cfdiId: string;
  polizaId: string;
  polizaFolio: string | null;
  direction: 'EMITIDO' | 'RECIBIDO';
  emisorRfc: string;
  receptorRfc: string;
  total: number;
  fecha: string;
}

function indexActivePolizas(
  polizas: readonly Poliza[],
  ejercicio?: number,
  periodo?: number
) {
  const hasScope = ejercicio !== undefined && periodo !== undefined;
  const activePolizas = hasScope
    ? polizas.filter(
        (p) =>
          p.ejercicio === ejercicio && p.periodo >= 1 && p.periodo <= Math.max(1, periodo)
      )
    : polizas;
  const polById = new Map<string, Poliza>();
  const polByUuid = new Map<string, Poliza>();
  for (const p of activePolizas) {
    polById.set(p.id, p);
    const uuids = [p.cfdiUuid, ...(p.cfdiUuids ?? []), ...p.movements.map((m) => m.cfdiUuid)];
    for (const u of uuids) {
      const clean = (u || '').trim().toUpperCase();
      if (clean && !polByUuid.has(clean)) polByUuid.set(clean, p);
    }
  }
  return { hasScope, polById, polByUuid };
}

function collectCfdisWithLivePoliza(
  cfdis: readonly CfdiDocument[],
  polizas: readonly Poliza[],
  predicate: (doc: CfdiDocument) => boolean,
  ejercicio?: number,
  periodo?: number
): CancelledCfdiWithLivePoliza[] {
  const { hasScope, polById, polByUuid } = indexActivePolizas(polizas, ejercicio, periodo);
  const seen = new Set<string>();
  const list: CancelledCfdiWithLivePoliza[] = [];
  for (const doc of cfdis) {
    if (!predicate(doc)) continue;
    const upperUuid = (doc.uuid || '').trim().toUpperCase();
    if (!upperUuid || seen.has(upperUuid)) continue;
    const linkedPol = (doc.polizaId ? polById.get(doc.polizaId) : undefined) ?? polByUuid.get(upperUuid);
    if (hasScope && !linkedPol) continue;
    const livePolizaId = linkedPol?.id ?? doc.polizaId ?? null;
    if (!livePolizaId) continue;
    seen.add(upperUuid);
    list.push({
      uuid: doc.uuid,
      cfdiId: doc.id,
      polizaId: livePolizaId,
      polizaFolio: linkedPol ? `${linkedPol.tipo}-${linkedPol.folio}` : (doc.polizaFolio ?? null),
      direction: doc.direction,
      emisorRfc: doc.emisorRfc,
      receptorRfc: doc.receptorRfc,
      total: doc.total,
      fecha: doc.fecha
    });
  }
  return list;
}

/**
 * Detects SAT-cancelled CFDIs that still reference a live poliza in the period scope.
 */
export function detectCancelledCfdisWithLivePoliza(
  cfdis: readonly CfdiDocument[],
  polizas: readonly Poliza[],
  ejercicio?: number,
  periodo?: number
): CancelledCfdiWithLivePoliza[] {
  return collectCfdisWithLivePoliza(
    cfdis,
    polizas,
    (doc) => doc.statusSat === 'CANCELADO',
    ejercicio,
    periodo
  );
}

/**
 * Detects non-cancelled CFDIs from EFOS 69-B DEFINITIVO emitters that still have a live poliza.
 */
export function detectEfosDefinitivoWithLivePoliza(
  cfdis: readonly CfdiDocument[],
  polizas: readonly Poliza[],
  ejercicio?: number,
  periodo?: number,
  thirdParties?: readonly ThirdPartyRecord[]
): CancelledCfdiWithLivePoliza[] {
  const tpByRfc = new Map<string, ThirdPartyRecord>();
  for (const tp of thirdParties ?? []) {
    if (tp.rfc) tpByRfc.set(tp.rfc.trim().toUpperCase(), tp);
  }
  return collectCfdisWithLivePoliza(
    cfdis,
    polizas,
    (doc) => {
      if (doc.statusSat === 'CANCELADO') return false;
      const tp = tpByRfc.get((doc.emisorRfc || '').trim().toUpperCase());
      return checkCfdi69BBlock(doc, tp?.estatus69B).severity === 'DEFINITIVO';
    },
    ejercicio,
    periodo
  );
}
