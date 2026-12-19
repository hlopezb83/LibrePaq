import { apiClient } from '../../lib/api-client';
import { formatCurrency, getDefaultDateForPeriod } from '../../lib/formatters';
import { buildInversePolizaDraft } from '../../shared/engine/poliza-productivity';
import type { Poliza } from '../../shared/types';
import { planCfdiReversal, type PolizaWithReversal } from './cfdi-reversal-plan';
import type { ReversalNotification, ReversalRequest } from './cfdi-reversal.service';

function polizaSuggestsBankCross(pol: Poliza, movements: readonly Poliza['movements'][number][]): boolean {
  if (pol.tipo === 'INGRESO' || pol.tipo === 'EGRESO') return true;
  return movements.some(
    (m) =>
      m.accountCode.startsWith('102-') ||
      Boolean(m.bankCodeOri || m.bankCodeDest || m.accountOri || m.accountDest || m.chequeNum)
  );
}

export async function applyCfdiReversals(
  params: ReversalRequest, targetPolizas: PolizaWithReversal[], allPolizas: PolizaWithReversal[],
  uuidsToReverse: Set<string>
) {
  const createPoliza = params.createPolizaFn ?? apiClient.createPoliza;
  const targetFecha = getDefaultDateForPeriod(params.currentYear, params.currentPeriod);
  let createdCount = 0;
  let blockedConcentratedCount = 0;
  let bankCrossCount = 0;
  const reversedPolizaIds = new Set<string>();
  const reversedUuids = new Set<string>();
  const reversePolizaIdByOrigId = new Map<string, string>();
  const reversePolizaIdByUuid = new Map<string, string>();
  let lastReversePolizaId: string | null = null;
  const notifications: ReversalNotification[] = [];

  for (const pol of targetPolizas) {
    const {
      polLinkedUuids, unreversedTargetUuids, otherActiveUuids, needsPartial, directMatching,
      matchingMovements, isPartial, alreadyPartiallyReversedUuids
    } = planCfdiReversal(pol, allPolizas, uuidsToReverse);

    // El UUID puede aparecer en el concepto original. El vínculo exige un reverso del mismo asiento.
    for (const uuid of polLinkedUuids) {
      if (!uuidsToReverse.has(uuid)) continue;
      const previousId = alreadyPartiallyReversedUuids.get(uuid);
      if (!previousId) continue;
      reversedUuids.add(uuid);
      reversePolizaIdByUuid.set(uuid, previousId);
    }
    if (polLinkedUuids.length > 0 && unreversedTargetUuids.length === 0) continue;

    if (needsPartial && !isPartial) {
      blockedConcentratedCount += 1;
      const title = `Reversión masiva bloqueada en ${pol.tipo} #${pol.folio}`;
      const description = `Esta póliza agrupa ${polLinkedUuids.length} CFDIs (${otherActiveUuids.length} no cancelados). Realiza un ajuste parcial en lugar de revertir toda la póliza.`;
      notifications.push({ type: 'warning', title, description });
      const warnFn = params.toast?.warning ?? params.toast?.error;
      warnFn?.(title, description);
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

    // Las claves persisten aunque el contador corrija la descripción.
    // El texto sólo identifica inversas históricas sin vínculo estructurado.
    const existingReverse = allPolizas.find((existing) => {
      if (existing.id === pol.id) return false;
      if (existing.systemJobKey?.startsWith('REVERSE_PARTIAL:')) return existing.systemJobKey === partialJobKey;
      if (existing.reversedPolizaId) return !isPartial && existing.reversedPolizaId === pol.id;
      return existing.systemJobKey === partialJobKey;
    }) ?? allPolizas.find((existing) => {
      if (existing.id === pol.id || existing.reversedPolizaId || existing.systemJobKey) return false;
      if (isPartial) return existing.concepto === partialConcepto;
      return existing.concepto.startsWith(expectedPrefix) &&
        ((existing.periodo === pol.periodo && pol.periodo === params.currentPeriod) ||
          (existing.periodo === params.currentPeriod && existing.concepto === expectedExact));
    });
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
      const title = `Póliza Inversa ${isPartial ? 'Parcial ' : ''}${created.tipo} #${created.folio} generada`;
      const description = `Reversión ${isPartial ? `parcial (${partialUuids.join(', ')}) ` : ''}de ${pol.tipo} #${pol.folio} por ${formatCurrency(created.totalCargos)}.`;
      notifications.push({ type: 'success', title, description });
      params.toast?.success(title, description);
    }
  }
  return {
    createdCount, blockedConcentratedCount, bankCrossCount, reversedPolizaIds, reversedUuids,
    reversePolizaIdByOrigId, reversePolizaIdByUuid, lastReversePolizaId, notifications
  };
}
