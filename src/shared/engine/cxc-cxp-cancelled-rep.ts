import type { CfdiDocument } from '../types';

/** UUIDs de facturas ligadas a algún REP (tipo P) cancelado: su saldo insoluto declarado no es confiable. */
export function collectCancelledRepTargets(
  cfdis: readonly CfdiDocument[],
  companyId?: string
): Set<string> {
  const targets = new Set<string>();
  for (const doc of cfdis) {
    if (doc.tipoComprobante !== 'P' || doc.statusSat !== 'CANCELADO') continue;
    if (companyId && doc.companyId && doc.companyId !== companyId) continue;
    for (const dr of doc.relatedDocs ?? []) {
      const uuid = (dr.idDocumento || '').trim().toUpperCase();
      if (uuid) targets.add(uuid);
    }
    const rel = (doc.uuidRelacionado || '').trim().toUpperCase();
    if (rel) targets.add(rel);
  }
  return targets;
}
