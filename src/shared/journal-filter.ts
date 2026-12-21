import { fromCents, sumCents, toCents } from './engine/invariants-and-math';
import type { Poliza, PolizaType } from './types';

export type JournalSource = Pick<Poliza, 'id' | 'companyId' | 'ejercicio' | 'periodo' | 'fecha' |
  'tipo' | 'folio' | 'concepto' | 'cfdiUuid' | 'cfdiUuids' | 'totalCargos' | 'totalAbonos'> & {
  movements: Pick<Poliza['movements'][number], 'cfdiUuid' | 'accountCode' | 'accountName' | 'concepto' | 'referencia'>[];
};

export interface PolizaAmountFilter {
  minAmount?: number | null;
  maxAmount?: number | null;
}

export function hasPolizaCfdi(pol: JournalSource): boolean {
  return Boolean(
    pol.cfdiUuid ||
      (pol.cfdiUuids && pol.cfdiUuids.length > 0) ||
      pol.movements.some((m) => Boolean(m.cfdiUuid))
  );
}

export function filterPolizas<T extends JournalSource>(
  polizas: T[],
  filterTipo: 'ALL' | PolizaType,
  originFilter: 'ALL' | 'WITH_CFDI' | 'MANUAL',
  searchQuery: string,
  amountFilter?: PolizaAmountFilter
): T[] {
  const minCents =
    amountFilter?.minAmount !== undefined && amountFilter.minAmount !== null && Number.isFinite(amountFilter.minAmount)
      ? toCents(amountFilter.minAmount)
      : null;
  const maxCents =
    amountFilter?.maxAmount !== undefined && amountFilter.maxAmount !== null && Number.isFinite(amountFilter.maxAmount)
      ? toCents(amountFilter.maxAmount)
      : null;

  return polizas.filter((p) => {
    if (filterTipo !== 'ALL' && p.tipo !== filterTipo) return false;
    const hasCfdi = hasPolizaCfdi(p);
    if (originFilter === 'WITH_CFDI' && !hasCfdi) return false;
    if (originFilter === 'MANUAL' && hasCfdi) return false;
    const totalCents = toCents(p.totalCargos);
    if (minCents !== null && totalCents < minCents) return false;
    if (maxCents !== null && totalCents > maxCents) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const fullFolio = `${p.tipo} #${p.folio}`.toLowerCase();
      const shortFolio = `${p.tipo.slice(0, 3)}-${p.folio}`.toLowerCase();
      const matchConcept = p.concepto.toLowerCase().includes(q);
      const matchFolio = fullFolio.includes(q) || shortFolio.includes(q) || String(p.folio).includes(q);
      const matchUuid =
        (p.cfdiUuid ? p.cfdiUuid.toLowerCase().includes(q) : false) ||
        Boolean(p.cfdiUuids?.some((u) => u.toLowerCase().includes(q)));
      const matchMovement = p.movements.some(
        (m) =>
          m.accountCode.toLowerCase().includes(q) ||
          m.accountName.toLowerCase().includes(q) ||
          m.referencia.toLowerCase().includes(q) ||
          m.concepto.toLowerCase().includes(q) ||
          Boolean(m.cfdiUuid?.toLowerCase().includes(q))
      );
      if (!matchConcept && !matchFolio && !matchUuid && !matchMovement) return false;
    }
    return true;
  }).sort((a, b) => {
    if (b.ejercicio !== a.ejercicio) return b.ejercicio - a.ejercicio;
    if (b.periodo !== a.periodo) return b.periodo - a.periodo;
    const dateCmp = (b.fecha || '').localeCompare(a.fecha || '');
    if (dateCmp !== 0) return dateCmp;
    if (b.folio !== a.folio) return b.folio - a.folio;
    return a.id.localeCompare(b.id);
  });
}

export function computePolizasTotals(filteredPolizas: JournalSource[]) {
  const totalCargosCents = sumCents(filteredPolizas.map((p) => p.totalCargos));
  const totalAbonosCents = sumCents(filteredPolizas.map((p) => p.totalAbonos));
  return {
    cargos: fromCents(totalCargosCents),
    abonos: fromCents(totalAbonosCents)
  };
}
