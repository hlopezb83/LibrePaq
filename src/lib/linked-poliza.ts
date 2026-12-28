import { readSearchParam } from '../routerSearchSchemas';
import type { Poliza } from '../shared/types';

export function linkedPolizaSearch(pol: Poliza) {
  return {
    companyId: pol.companyId, polizaId: pol.id,
    ejercicio: String(pol.ejercicio), periodo: String(pol.periodo),
    search: `${pol.tipo} #${pol.folio}`
  };
}

export function linkedPolizaTarget(search: unknown, companyId: string, query: string) {
  const id = readSearchParam(search, 'polizaId');
  const year = Number(readSearchParam(search, 'ejercicio'));
  const period = Number(readSearchParam(search, 'periodo'));
  // El expediente MCP aporta la clave exacta sin la etiqueta de búsqueda que agrega la Bóveda.
  if (!id?.trim() || query !== (readSearchParam(search, 'search') ?? '') ||
      !Number.isInteger(year) || year < 2000 || year > 2100 ||
      !Number.isInteger(period) || period < 1 || period > 13) return null;
  return { id, year, period, companyId: readSearchParam(search, 'companyId') || companyId };
}

export function matchLinkedPoliza(pol: Poliza, target: NonNullable<ReturnType<typeof linkedPolizaTarget>>) {
  return pol.companyId === target.companyId && pol.id === target.id &&
    pol.ejercicio === target.year && pol.periodo === target.period;
}
