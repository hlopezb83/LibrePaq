import type { CfdiDocument } from '../types';

/** UUIDs de facturas (tipo I) canceladas en SAT para evitar que REPs/NCs vigentes corrompan saldos o flujo. */
export function collectCancelledInvoiceUuids(
  cfdis: readonly CfdiDocument[],
  companyId?: string
): Set<string> {
  const cancelled = new Set<string>();
  for (const doc of cfdis) {
    if (doc.tipoComprobante !== 'I' || doc.statusSat !== 'CANCELADO') continue;
    if (companyId && doc.companyId && doc.companyId !== companyId) continue;
    const uuid = (doc.uuid || '').trim().toUpperCase();
    if (uuid) cancelled.add(uuid);
  }
  return cancelled;
}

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
