import type { CfdiDocument, Poliza } from '../../shared/types';
import { collectPolizaUniqueUuids } from './filterPolizas';
import { createPolizaSnapshot, isPolizaSnapshotDirty, isValidSatUuid, mapPolizaMovementsToDraft } from './polizaDirtyCheck';
import type { DraftMovement } from './poliza-editor.types';

export type DraftRep = {
  tipo: Poliza['tipo']; fecha: string; concepto: string; cfdiUuids: string[]; movements: DraftMovement[];
};
export type PairRep = { original: CfdiDocument; next?: CfdiDocument };
export const uuid = (raw?: string | null) => raw?.trim().toUpperCase() || '';
export const folio = (doc: CfdiDocument) => (doc.serie + doc.folio).trim() || doc.uuid;

export function locatePairs(docs: CfdiDocument[], candidates: CfdiDocument[]): PairRep[] {
  return docs.filter(d => d.tipoComprobante === 'P' && d.repSustituto).map(original => {
    const others = candidates.filter(d => d.companyId === original.companyId &&
      uuid(d.uuid) === uuid(original.repSustituto?.uuid));
    return { original, next: others.length === 1 ? others[0] : undefined };
  });
}

export function pendingReason({ original: o, next: n }: PairRep, journal: Poliza, year?: number) {
  const info = o.repSustituto;
  if (!info?.uuid) return 'Hay varios candidatos. Revisa los XML en la Bóveda.';
  if (!n || n.companyId !== journal.companyId || o.companyId !== journal.companyId ||
    !isValidSatUuid(o.uuid) || !isValidSatUuid(n.uuid) || uuid(o.uuid) === uuid(n.uuid) ||
    uuid(info.uuid) !== uuid(n.uuid) || n.tipoComprobante !== 'P' || o.tipoComprobante !== 'P' ||
    n.direction !== o.direction || n.statusSat !== 'VIGENTE' || n.tipoCambioInvalido || n.repSustituto ||
    !n.emisorRfc || !n.receptorRfc || uuid(n.emisorRfc) !== uuid(o.emisorRfc) || uuid(n.receptorRfc) !== uuid(o.receptorRfc)) {
    return 'Revisa el XML y la vigencia del sustituto en la Bóveda.';
  }
  if (o.polizaId !== journal.id || !collectPolizaUniqueUuids(journal).includes(uuid(o.uuid)) ||
    n.polizaId || info.polizaId || collectPolizaUniqueUuids(journal).includes(uuid(n.uuid))) {
    return 'Los vínculos de la póliza cambiaron o el sustituto ya tiene póliza. Actualiza la consulta.';
  }
  if (o.statusSat !== 'CANCELADO') return 'Falta confirmar la baja del original en la Bóveda. Puedes revisar las partidas mientras tanto.';
  const month = journal.ejercicio + '-' + String(journal.periodo).padStart(2, '0');
  if (journal.ejercicio !== year || !o.fechaPago || o.fechaPago.slice(0, 10) !== n.fechaPago?.slice(0, 10) ||
    !o.fechaPago.startsWith(month + '-') || !journal.fecha.startsWith(month + '-') || journal.periodo > 12) {
    return 'Verifica el ejercicio y el mes del pago con Contabilidad.';
  }
  return '';
}

// Una sustitución de soporte conserva la posición en la cabecera y toda partida ajena.
export function changeSupport(draft: Pick<DraftRep, 'cfdiUuids' | 'movements'>, from: string, to: string) {
  const old = uuid(from), target = uuid(to);
  const linked = draft.cfdiUuids.map(uuid);
  if (!old || !target || !linked.includes(old) || linked.includes(target) ||
    draft.movements.some(m => uuid(m.cfdiUuid) === target)) return null;
  return {
    cfdiUuids: draft.cfdiUuids.map(key => uuid(key) === old ? target : key),
    movements: draft.movements.map(m => uuid(m.cfdiUuid) === old ? { ...m, cfdiUuid: target } : m)
  };
}

export function journalSnapshot(p: Poliza) {
  return createPolizaSnapshot({ ...p, cfdiUuids: collectPolizaUniqueUuids(p),
    movements: mapPolizaMovementsToDraft(p, true) });
}

export function verifySupport(original: Poliza, current: Poliza, pairs: PairRep[],
  refreshed: CfdiDocument[], draft: DraftRep, year: number | undefined) {
  const changed = 'Los comprobantes o la póliza cambiaron. Vuelve a abrir la póliza y revisa los vínculos.';
  if (current.companyId !== original.companyId || current.id !== original.id || current.folio !== original.folio ||
    current.ejercicio !== original.ejercicio || current.periodo !== original.periodo ||
    draft.tipo !== original.tipo || draft.fecha !== original.fecha) throw Error(changed);
  const snapshot = journalSnapshot(current);
  const applied = !isPolizaSnapshotDirty(snapshot, createPolizaSnapshot(draft));
  if (!applied && (current.reviewStatus !== original.reviewStatus ||
    isPolizaSnapshotDirty(journalSnapshot(original), snapshot))) throw Error(changed);
  for (const pair of pairs) {
    const o = refreshed.find(d => d.id === pair.original.id);
    const n = refreshed.find(d => d.id === pair.next?.id);
    if (!o || !n || uuid(o.uuid) !== uuid(pair.original.uuid) || uuid(n.uuid) !== uuid(pair.next?.uuid) ||
      o.companyId !== current.companyId || n.companyId !== current.companyId ||
      uuid(o.repSustituto?.uuid) !== uuid(n.uuid) || o.statusSat !== 'CANCELADO' || n.statusSat !== 'VIGENTE' ||
      n.repSustituto || n.tipoCambioInvalido || n.total !== pair.next?.total || o.total !== pair.original.total ||
      (applied ? o.polizaId || n.polizaId !== current.id : pendingReason({ original: o, next: n }, current, year))) {
      throw Error(changed);
    }
  }
  return applied ? 'applied' : 'ready';
}
