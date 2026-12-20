import type { QueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import type { CfdiDocument } from '../../shared/types';
import { applyCfdiReversals } from './cfdi-reversal-execute';
import type { PolizaWithReversal } from './cfdi-reversal-plan';

export function collectCancelledWithPolizaTargets(params: {
  scopedCfdis: readonly CfdiDocument[];
  allCfdis: readonly CfdiDocument[];
  satBatchAlerts?: ReadonlyArray<{ cfdiId: string; uuid: string }>;
  dismissedIds: ReadonlySet<string>;
}): Array<{ id: string; uuid: string; polizaId: string | null }> {
  const map = new Map<string, { id: string; uuid: string; polizaId: string | null }>();
  for (const c of params.scopedCfdis) {
    if (c.statusSat === 'CANCELADO' && Boolean(c.polizaId) && !params.dismissedIds.has(c.id)) {
      map.set(c.id, { id: c.id, uuid: c.uuid, polizaId: c.polizaId ?? null });
    }
  }
  for (const a of params.satBatchAlerts ?? []) {
    if (params.dismissedIds.has(a.cfdiId)) continue;
    const found = params.allCfdis.find((c) => c.id === a.cfdiId);
    if (found) {
      if (found.statusSat === 'CANCELADO' && found.polizaId) {
        map.set(found.id, { id: found.id, uuid: found.uuid, polizaId: found.polizaId });
      }
    } else {
      map.set(a.cfdiId, { id: a.cfdiId, uuid: a.uuid, polizaId: null });
    }
  }
  return Array.from(map.values());
}

export interface ReversalNotification {
  type: 'success' | 'warning' | 'info' | 'error';
  title: string;
  description?: string;
}

export interface ReversalRequest {
  companyId: string;
  currentYear: number;
  currentPeriod: number;
  isPeriodLocked: boolean;
  isReadOnlyClient: boolean;
  targetCfdis: readonly Pick<CfdiDocument, 'id' | 'uuid' | 'polizaId'>[];
  queryClient: QueryClient;
  unlinkCfdiPolizas?: (companyId: string, cfdiIds: string[]) => Promise<void>;
  getPolizasFn?: typeof apiClient.getPolizas;
  createPolizaFn?: typeof apiClient.createPoliza;
  onResult?: (summary: { createdCount: number; blockedConcentratedCount: number; unlinkedCount: number }) => void;
  onNotifications?: (notifications: ReversalNotification[]) => void;
  toast?: {
    success: (title: string, desc?: string) => void;
    info: (title: string, desc?: string) => void;
    warning?: (title: string, desc?: string) => void;
    error: (title: string, desc?: string) => void;
  };
}

export async function reverseCancelledCfdiPolizas(params: ReversalRequest): Promise<number> {
  if (params.isReadOnlyClient) {
    throw new Error('Acceso de solo lectura: no puedes generar pólizas inversas.');
  }
  if (params.isPeriodLocked) {
    throw new Error(
      `El periodo P${String(params.currentPeriod).padStart(2, '0')}/${params.currentYear} está bloqueado ante el SAT.`
    );
  }

  const getPolizas = params.getPolizasFn ?? apiClient.getPolizas;
  const allPolizas = (await getPolizas(params.companyId, undefined, 'ALL'))
    .filter((p) => p.companyId === params.companyId);
  const polizaIdsToReverse = new Set<string>();
  const uuidsToReverse = new Set<string>();

  for (const c of params.targetCfdis) {
    if (c.polizaId) polizaIdsToReverse.add(c.polizaId);
    if (c.uuid) uuidsToReverse.add(c.uuid.trim().toUpperCase());
  }

  const targetPolizas = allPolizas.filter((p: PolizaWithReversal) => {
    const isReversal =
      Boolean(p.reversedPolizaId) ||
      (typeof p.systemJobKey === 'string' &&
        (p.systemJobKey.startsWith('REVERSE:') || p.systemJobKey.startsWith('REVERSE_PARTIAL:')));
    if (isReversal) return false;
    if (polizaIdsToReverse.has(p.id)) return true;
    return (
      Boolean(p.cfdiUuid && uuidsToReverse.has(p.cfdiUuid.trim().toUpperCase())) ||
      Boolean(p.cfdiUuids?.some((u) => uuidsToReverse.has(u.trim().toUpperCase())))
    );
  });

  if (targetPolizas.length === 0) {
    const notifications: ReversalNotification[] = [{
      type: 'info',
      title: 'Sin pólizas activas por revertir',
      description: 'No se encontró la póliza original asociada.'
    }];
    params.toast?.info(notifications[0]!.title, notifications[0]!.description);
    params.onResult?.({ createdCount: 0, blockedConcentratedCount: 0, unlinkedCount: 0 });
    params.onNotifications?.(notifications);
    return 0;
  }

  const {
    createdCount, blockedConcentratedCount, bankCrossCount, reversedPolizaIds, reversedUuids,
    reversePolizaIdByOrigId, reversePolizaIdByUuid, lastReversePolizaId, notifications
  } = await applyCfdiReversals(params, targetPolizas, allPolizas, uuidsToReverse);

  const cfdiTargetsToUnlink = params.targetCfdis.filter(
    (c) =>
      (c.polizaId && reversedPolizaIds.has(c.polizaId)) ||
      (c.uuid && reversedUuids.has(c.uuid.trim().toUpperCase()))
  );
  const cfdiIdsToUnlink = cfdiTargetsToUnlink.map((c) => c.id);

  if (cfdiIdsToUnlink.length > 0) {
    if (params.unlinkCfdiPolizas) {
      await params.unlinkCfdiPolizas(params.companyId, cfdiIdsToUnlink);
    } else {
      const groupedByReverseId = new Map<string, string[]>();
      for (const c of cfdiTargetsToUnlink) {
        const revId =
          (c.polizaId ? reversePolizaIdByOrigId.get(c.polizaId) : undefined) ??
          (c.uuid ? reversePolizaIdByUuid.get(c.uuid.trim().toUpperCase()) : undefined) ??
          lastReversePolizaId ??
          '';
        const list = groupedByReverseId.get(revId) ?? [];
        list.push(c.id);
        groupedByReverseId.set(revId, list);
      }
      for (const [revId, ids] of groupedByReverseId.entries()) {
        await apiClient.unlinkReversedCancelledCfdis(params.companyId, ids, revId || undefined);
      }
    }
    const unlinkSet = new Set(cfdiIdsToUnlink);
    params.queryClient.setQueryData<CfdiDocument[]>(['cfdis', params.companyId], (prev) =>
      prev?.map((c) => (unlinkSet.has(c.id) ? { ...c, polizaId: null, polizaFolio: null } : c))
    );
  }

  params.onResult?.({ createdCount, blockedConcentratedCount, unlinkedCount: cfdiIdsToUnlink.length });

  if (createdCount === 0) {
    if (blockedConcentratedCount === 0) {
      const title = 'Pólizas ya revertidas';
      const description = 'Las pólizas de los CFDIs cancelados ya cuentan con una póliza inversa en el ejercicio.';
      notifications.push({ type: 'info', title, description });
      params.toast?.info(title, description);
    }
    params.onNotifications?.(notifications);
    return 0;
  }

  if (targetPolizas.length > 1) {
    const title = `Se generaron ${createdCount} póliza(s) inversa(s)`;
    const description = 'La contabilidad quedó revertida sin duplicar vínculos CFDI.';
    notifications.push({ type: 'success', title, description });
    params.toast?.success(title, description);
  }
  if (bankCrossCount > 0) {
    const title = 'Verifica conciliación bancaria';
    const description = `${bankCrossCount === 1 ? 'La póliza revertida involucra' : `${bankCrossCount} pólizas revertidas involucran`} movimientos bancarios (INGRESO/EGRESO/102-). Revisa si existen cruces o conciliaciones bancarias por deshacer.`;
    notifications.push({ type: 'warning', title, description });
    const warnFn = params.toast?.warning ?? params.toast?.info;
    warnFn?.(title, description);
  }
  params.onNotifications?.(notifications);

  invalidateAccountingQueries(params.queryClient, [
    'polizas', 'accounts', 'account-ledger', 'reports', 'dashboard', 'cfdis', 'fiscal-workpaper', 'diot', 'sat-xml'
  ]);

  return createdCount;
}
