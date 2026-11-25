import type { AccountWithBalance } from '../types';
import { fromCents, toCents } from './invariants-and-math';
import type { JoinedPolizaMovementInput } from './financial-reports.engine';

/** Ronda 16 (P0-25): cuenta técnica que absorbe el descuadre de pólizas mixtas al filtrar por segmento. */
export const INTER_SEGMENT_BRIDGE_ACCOUNT_ID = '__cuenta_puente_inter_segmento__';
export const INTER_SEGMENT_BRIDGE_ACCOUNT_NAME = 'Cuenta Puente Inter-Segmento';

function buildBridgeAccount(): AccountWithBalance {
  return {
    id: INTER_SEGMENT_BRIDGE_ACCOUNT_ID,
    companyId: '',
    code: '205-99-999',
    name: INTER_SEGMENT_BRIDGE_ACCOUNT_NAME,
    type: 'PASIVO',
    nature: 'ACREEDORA',
    satGroupCode: '205.99',
    level: 1,
    parentCode: null,
    isAffectable: true,
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  };
}

function resolvePoliza(row: JoinedPolizaMovementInput) {
  return Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
}

/**
 * Filtra movimientos al segmento y, por cada póliza mixta descuadrada dentro del segmento,
 * agrega una contrapartida técnica en "Cuenta Puente Inter-Segmento" para que el balance cuadre.
 * Decisión aprobada Ronda 16: con segmento activo se anulan TODOS los `initialBalance`
 * (ver `zeroAllInitialBalances` en `rollUpTrialBalanceAccounts`).
 */
export function scopeMovementsToSegment(
  accounts: AccountWithBalance[],
  movs: JoinedPolizaMovementInput[],
  segmentId: string | null
): { accounts: AccountWithBalance[]; movs: JoinedPolizaMovementInput[] } {
  if (!segmentId) return { accounts, movs };
  const scoped = movs.filter((row) => (row.business_segment_id ?? null) === segmentId);
  const groups = new Map<
    string,
    { net: number; sample: JoinedPolizaMovementInput }
  >();
  for (const row of scoped) {
    const p = resolvePoliza(row);
    if (!p) continue;
    const key = row.poliza_id ?? `period:${p.ejercicio}:${p.periodo}:${p.origin ?? ''}`;
    const entry = groups.get(key) ?? { net: 0, sample: row };
    entry.net += toCents(row.cargo) - toCents(row.abono);
    groups.set(key, entry);
  }
  const bridges: JoinedPolizaMovementInput[] = [];
  for (const { net, sample } of groups.values()) {
    if (net === 0) continue;
    bridges.push({
      account_id: INTER_SEGMENT_BRIDGE_ACCOUNT_ID,
      cargo: net < 0 ? fromCents(-net) : 0,
      abono: net > 0 ? fromCents(net) : 0,
      business_segment_id: segmentId,
      poliza_id: sample.poliza_id,
      polizas: resolvePoliza(sample) ?? null
    });
  }
  if (bridges.length === 0) return { accounts, movs: scoped };
  const hasBridge = accounts.some((a) => a.id === INTER_SEGMENT_BRIDGE_ACCOUNT_ID);
  return {
    accounts: hasBridge ? accounts : [...accounts, buildBridgeAccount()],
    movs: [...scoped, ...bridges]
  };
}
