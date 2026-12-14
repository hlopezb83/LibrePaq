import { sumCents } from '../../shared/engine/invariants-and-math';
import type { Poliza } from '../../shared/types';
export type PolizaWithReversal = Poliza & { reversedPolizaId?: string | null; systemJobKey?: string | null };

function collectPartiallyReversedUuids(
  allPolizas: readonly PolizaWithReversal[],
  origPol: Poliza
): Map<string, string> {
  const reversed = new Map<string, string>();
  const prefix = `REVERSE_PARTIAL:${origPol.id}:`;
  const conceptTail = `) de ${origPol.tipo} #${origPol.folio}:`;
  const addCsv = (csv: string, reversalId: string) => {
    for (const u of csv.split(',')) {
      const clean = u.trim().toUpperCase();
      if (clean && !reversed.has(clean)) reversed.set(clean, reversalId);
    }
  };
  for (const existing of allPolizas) {
    if (existing.id === origPol.id) continue;
    if (existing.systemJobKey) {
      if (existing.systemJobKey.startsWith(prefix)) {
        addCsv(existing.systemJobKey.slice(prefix.length), existing.id);
      }
    } else if (existing.concepto.startsWith('Reverso parcial (') && existing.concepto.includes(conceptTail)) {
      addCsv(existing.concepto.slice('Reverso parcial ('.length, existing.concepto.indexOf(conceptTail)), existing.id);
    }
  }
  return reversed;
}

export function planCfdiReversal(
  pol: PolizaWithReversal,
  allPolizas: readonly PolizaWithReversal[],
  uuidsToReverse: ReadonlySet<string>
) {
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
    allPolizas,
    pol
  );
  const unreversedTargetUuids = polLinkedUuids.filter(
    (u) => uuidsToReverse.has(u) && !alreadyPartiallyReversedUuids.has(u)
  );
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

  return {
    polLinkedUuids, unreversedTargetUuids, otherActiveUuids, needsPartial, directMatching,
    matchingMovements, isPartial, alreadyPartiallyReversedUuids
  };
}
