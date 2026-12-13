import type { CreatePolizaPayload } from '../data-client.types';
import type { Poliza, PolizaType } from '../../shared/types';
import type { GuestDemoState } from './guest-demo-store';

export function nextDemoFolio(
  rows: Poliza[], companyId: string, tipo: PolizaType, year: number, period: number
) {
  return 1 + rows.reduce((max, p) =>
    p.companyId === companyId && p.tipo === tipo && p.ejercicio === year && p.periodo === period
      ? Math.max(max, p.folio) : max, 0);
}

export function assertNewDemoOperation(rows: Poliza[], input: CreatePolizaPayload) {
  if (rows.some(p => p.companyId === input.companyId && (
    (input.reversedPolizaId && input.reversedPolizaId === p.reversedPolizaId) ||
    (input.systemJobKey && input.systemJobKey === p.systemJobKey) ||
    (input.id && input.id === p.id)
  ))) throw new Error('Esta operación ya tiene una póliza registrada.');
}

function uuids(pol: Poliza) {
  return new Set([pol.cfdiUuid, ...(pol.cfdiUuids ?? []), ...pol.movements.map(m => m.cfdiUuid)]
    .map(uuid => uuid?.trim().toUpperCase()).filter((uuid): uuid is string => Boolean(uuid)));
}

/** Conserva otros vínculos manuales si se retira la asociación más reciente. */
export function syncDemoPolizaLinks(state: GuestDemoState, pol: Poliza, removed = false) {
  const linked = removed ? new Set<string>() : uuids(pol);
  if (!removed) pol.cfdiUuids = Array.from(linked);
  for (const cfdi of state.cfdis) {
    if (cfdi.companyId !== pol.companyId) continue;
    const uuid = cfdi.uuid.trim().toUpperCase();
    if (!linked.has(uuid) && cfdi.polizaId !== pol.id) continue;
    const current = linked.has(uuid) ? pol : state.polizas.find(other =>
      other.companyId === pol.companyId && other.id !== pol.id && uuids(other).has(uuid));
    cfdi.polizaId = current?.id ?? null;
    cfdi.polizaFolio = current ? `${current.tipo.slice(0, 3)}-${current.folio}` : null;
  }
}
