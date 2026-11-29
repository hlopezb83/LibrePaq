import type { QueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { formatCurrency, getDefaultDateForPeriod } from '../../lib/formatters';
import { sumCents } from '../../shared/engine/invariants-and-math';
import { buildInversePolizaDraft } from '../../shared/engine/poliza-productivity';
import type { CfdiDocument, Poliza } from '../../shared/types';

type PolizaWithReversal = Poliza & { reversedPolizaId?: string | null; systemJobKey?: string | null };

function collectPartiallyReversedUuids(
  allPolizas: readonly PolizaWithReversal[],
  origPol: Poliza
): Set<string> {
  const reversed = new Set<string>();
  const prefix = `REVERSE_PARTIAL:${origPol.id}:`;
  const conceptTail = `) de ${origPol.tipo} #${origPol.folio}:`;
  const addCsv = (csv: string) => {
    for (const u of csv.split(',')) {
      const clean = u.trim().toUpperCase();
      if (clean) reversed.add(clean);
    }
  };
  for (const existing of allPolizas) {
    if (typeof existing.systemJobKey === 'string' && existing.systemJobKey.startsWith(prefix)) {
      addCsv(existing.systemJobKey.slice(prefix.length));
    } else if (existing.concepto.startsWith('Reverso parcial (') && existing.concepto.includes(conceptTail)) {
      addCsv(existing.concepto.slice('Reverso parcial ('.length, existing.concepto.indexOf(conceptTail)));
    }
  }
  return reversed;
}

function polizaSuggestsBankCross(pol: Poliza, movements: readonly Poliza['movements'][number][]): boolean {
  if (pol.tipo === 'INGRESO' || pol.tipo === 'EGRESO') return true;
  return movements.some(
    (m) =>
      m.accountCode.startsWith('102-') ||
      Boolean(m.bankCodeOri || m.bankCodeDest || m.accountOri || m.accountDest || m.chequeNum)
  );
}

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

export async function reverseCancelledCfdiPolizas(params: {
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
  toast: {
    success: (title: string, desc?: string) => void;
    info: (title: string, desc?: string) => void;
    warning?: (title: string, desc?: string) => void;
    error: (title: string, desc?: string) => void;
  };
}): Promise<number> {
  if (params.isReadOnlyClient) {
    throw new Error('Acceso de solo lectura: no puedes generar pólizas inversas.');
  }
  if (params.isPeriodLocked) {
    throw new Error(
      `El periodo P${String(params.currentPeriod).padStart(2, '0')}/${params.currentYear} está bloqueado ante el SAT.`
    );
  }

  const getPolizas = params.getPolizasFn ?? apiClient.getPolizas;
  const createPoliza = params.createPolizaFn ?? apiClient.createPoliza;
  const allPolizas = await getPolizas(params.companyId, undefined, 'ALL');
  const polizaIdsToReverse = new Set<string>();
  const uuidsToReverse = new Set<string>();

  for (const c of params.targetCfdis) {
    if (c.polizaId) polizaIdsToReverse.add(c.polizaId);
    if (c.uuid) uuidsToReverse.add(c.uuid.trim().toUpperCase());
  }

  const targetPolizas = (allPolizas as PolizaWithReversal[]).filter((p) => {
    if (polizaIdsToReverse.has(p.id)) return true;
    const isReversal =
      Boolean(p.reversedPolizaId) ||
      (typeof p.systemJobKey === 'string' &&
        (p.systemJobKey.startsWith('REVERSE:') || p.systemJobKey.startsWith('REVERSE_PARTIAL:')));
    if (isReversal) return false;
    return (
      Boolean(p.cfdiUuid && uuidsToReverse.has(p.cfdiUuid.trim().toUpperCase())) ||
      Boolean(p.cfdiUuids?.some((u) => uuidsToReverse.has(u.trim().toUpperCase())))
    );
  });

  if (targetPolizas.length === 0) {
    params.toast.info(
      'Sin pólizas activas por revertir',
      'No se encontró la póliza original asociada.'
    );
    params.onResult?.({ createdCount: 0, blockedConcentratedCount: 0, unlinkedCount: 0 });
    return 0;
  }

  const targetFecha = getDefaultDateForPeriod(params.currentYear, params.currentPeriod);
  let createdCount = 0;
  let blockedConcentratedCount = 0;
  let bankCrossCount = 0;
  const reversedPolizaIds = new Set<string>();
  const reversedUuids = new Set<string>();
  const reversePolizaIdByOrigId = new Map<string, string>();
  const reversePolizaIdByUuid = new Map<string, string>();
  let lastReversePolizaId: string | null = null;

  for (const pol of targetPolizas) {
    const polLinkedUuids = Array.from(
      new Set(
        [
          ...(pol.cfdiUuid ? [pol.cfdiUuid] : []),
          ...(pol.cfdiUuids ?? []),
          ...pol.movements.map((m) => m.cfdiUuid ?? '')
        ]
          .map((u) => u.trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const alreadyPartiallyReversedUuids = collectPartiallyReversedUuids(
      allPolizas as PolizaWithReversal[],
      pol
    );
    const unreversedTargetUuids = polLinkedUuids.filter(
      (u) => uuidsToReverse.has(u) && !alreadyPartiallyReversedUuids.has(u)
    );
    if (polLinkedUuids.length > 0 && unreversedTargetUuids.length === 0) {
      const partialPrefix = `REVERSE_PARTIAL:${pol.id}:`;
      for (const u of polLinkedUuids) {
        if (!uuidsToReverse.has(u)) continue;
        const matchPartial = (allPolizas as PolizaWithReversal[]).find(
          (ex) =>
            (typeof ex.systemJobKey === 'string' &&
              ex.systemJobKey.startsWith(partialPrefix) &&
              ex.systemJobKey.toUpperCase().includes(u)) ||
            ex.concepto.toUpperCase().includes(u)
        );
        if (matchPartial) {
          reversedUuids.add(u);
          reversePolizaIdByUuid.set(u, matchPartial.id);
          lastReversePolizaId = matchPartial.id;
        }
      }
      continue;
    }

    const otherActiveUuids = polLinkedUuids.filter(
      (u) => !uuidsToReverse.has(u) && !alreadyPartiallyReversedUuids.has(u)
    );
    const hasPriorPartial = alreadyPartiallyReversedUuids.size > 0;
    const needsPartial = otherActiveUuids.length > 0 || hasPriorPartial;
    const directMatching = needsPartial
      ? pol.movements.filter((m) => {
          const movUuid = (m.cfdiUuid ?? '').trim().toUpperCase();
          return movUuid !== '' && uuidsToReverse.has(movUuid) && !alreadyPartiallyReversedUuids.has(movUuid);
        })
      : [];
    const matchingMovements =
      directMatching.length > 0 || otherActiveUuids.length > 0
        ? directMatching
        : needsPartial
          ? pol.movements.filter((m) => {
              const movUuid = (m.cfdiUuid ?? '').trim().toUpperCase();
              return !alreadyPartiallyReversedUuids.has(movUuid);
            })
          : [];
    const subsetCargosCents = sumCents(matchingMovements.map((m) => m.cargo));
    const subsetAbonosCents = sumCents(matchingMovements.map((m) => m.abono));
    const isPartial =
      needsPartial &&
      matchingMovements.length > 0 &&
      subsetCargosCents > 0 &&
      subsetCargosCents === subsetAbonosCents;

    if (needsPartial && !isPartial) {
      blockedConcentratedCount += 1;
      const warnFn = params.toast.warning ?? params.toast.error;
      warnFn(
        `Reversión masiva bloqueada en ${pol.tipo} #${pol.folio}`,
        `Esta póliza agrupa ${polLinkedUuids.length} CFDIs (${otherActiveUuids.length} no cancelados). Realiza un ajuste parcial en lugar de revertir toda la póliza.`
      );
      continue;
    }

    const partialUuids = isPartial
      ? directMatching.length > 0
        ? Array.from(new Set(matchingMovements.map((m) => (m.cfdiUuid ?? '').trim().toUpperCase()).filter(Boolean)))
        : unreversedTargetUuids
      : polLinkedUuids;
    const partialJobKey = isPartial ? `REVERSE_PARTIAL:${pol.id}:${partialUuids.slice().sort().join(',')}` : `REVERSE:${pol.id}`;
    const expectedPrefix = `Reverso de ${pol.tipo} #${pol.folio}:`;
    const expectedExact = `${expectedPrefix} ${pol.concepto}`;
    const partialConcepto = `Reverso parcial (${partialUuids.join(', ')}) de ${pol.tipo} #${pol.folio}: ${pol.concepto}`;

    const existingReverse = (allPolizas as PolizaWithReversal[]).find((existing) =>
      isPartial
        ? existing.systemJobKey === partialJobKey || existing.concepto === partialConcepto
        : existing.reversedPolizaId === pol.id ||
          (existing.concepto.startsWith(expectedPrefix) &&
            ((existing.periodo === pol.periodo && pol.periodo === params.currentPeriod) ||
              (existing.periodo === params.currentPeriod && existing.concepto === expectedExact)))
    );
    if (existingReverse) {
      if (!isPartial) {
        reversedPolizaIds.add(pol.id);
        reversePolizaIdByOrigId.set(pol.id, existingReverse.id);
      }
      lastReversePolizaId = existingReverse.id;
      for (const u of partialUuids) {
        reversedUuids.add(u);
        reversePolizaIdByUuid.set(u, existingReverse.id);
      }
      continue;
    }

    const baseDraft = buildInversePolizaDraft(
      isPartial ? { ...pol, movements: matchingMovements } : pol,
      { fecha: targetFecha, periodo: params.currentPeriod }
    );
    const draft = {
      ...baseDraft,
      ...(isPartial ? { concepto: partialConcepto, reversedPolizaId: null } : { reversedPolizaId: pol.id }),
      systemJobKey: partialJobKey
    };
    const created = await createPoliza(draft);
    allPolizas.push(created);
    createdCount += 1;
    if (polizaSuggestsBankCross(pol, isPartial ? matchingMovements : pol.movements)) {
      bankCrossCount += 1;
    }
    if (!isPartial) {
      reversedPolizaIds.add(pol.id);
      reversePolizaIdByOrigId.set(pol.id, created.id);
    }
    lastReversePolizaId = created.id;
    for (const u of partialUuids) {
      reversedUuids.add(u);
      reversePolizaIdByUuid.set(u, created.id);
    }
    if (targetPolizas.length === 1) {
      params.toast.success(
        `Póliza Inversa ${isPartial ? 'Parcial ' : ''}${created.tipo} #${created.folio} generada`,
        `Reversión ${isPartial ? `parcial (${partialUuids.join(', ')}) ` : ''}de ${pol.tipo} #${pol.folio} por ${formatCurrency(created.totalCargos)}.`
      );
    }
  }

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
      params.toast.info(
        'Pólizas ya revertidas',
        'Las pólizas de los CFDIs cancelados ya cuentan con una póliza inversa en el ejercicio.'
      );
    }
    return 0;
  }

  if (targetPolizas.length > 1) {
    params.toast.success(
      `Se generaron ${createdCount} póliza(s) inversa(s)`,
      'La contabilidad quedó revertida sin duplicar vínculos CFDI.'
    );
  }
  if (bankCrossCount > 0) {
    const warnFn = params.toast.warning ?? params.toast.info;
    warnFn(
      'Verifica conciliación bancaria',
      `${bankCrossCount === 1 ? 'La póliza revertida involucra' : `${bankCrossCount} pólizas revertidas involucran`} movimientos bancarios (INGRESO/EGRESO/102-). Revisa si existen cruces o conciliaciones bancarias por deshacer.`
    );
  }

  invalidateAccountingQueries(params.queryClient, [
    'polizas', 'accounts', 'account-ledger', 'reports', 'dashboard', 'cfdis', 'fiscal-workpaper', 'diot', 'sat-xml'
  ]);

  return createdCount;
}
