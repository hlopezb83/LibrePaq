import { isJsonRecord } from '../../shared/json-record';
import { z } from 'zod';

// Las consultas filtran por empresa. Una respuesta parcial no debe parecer un catálogo vacío.
export function readRows(value: unknown, companyId?: string): Record<string, unknown>[] {
  if (!Array.isArray(value) || !value.every(isJsonRecord)) throw Error('Filas de consulta inválidas.');
  if (companyId && value.some(row => row.company_id != null && row.company_id !== companyId)) {
    throw Error('La consulta contiene registros de otra empresa.');
  }
  return value;
}

export function readRowId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw Error('Identificador de registro inválido.');
  return value;
}

export function readDbAmount(value: unknown): number {
  const amount = typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
  if (typeof amount !== 'number' || !Number.isSafeInteger(Math.round(amount * 100))) {
    throw Error('Importe fuera de rango o inválido.');
  }
  return amount;
}

const period = z.object({
  company_id: z.string().optional(), ejercicio: z.int(), periodo: z.int().min(1).max(13),
});

export function readJoinedPeriod(value: unknown, companyId: string, filteredYear?: number) {
  const single: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
  const candidate = filteredYear !== undefined && isJsonRecord(single) ? { ejercicio: filteredYear, ...single } : single;
  const row = period.safeParse(candidate).data;
  if (!row || (filteredYear !== undefined && row.ejercicio !== filteredYear) || (row.company_id != null && row.company_id !== companyId)) {
    throw Error('Periodo de la póliza inválido para la empresa.');
  }
  return row;
}

const locks = z.array(period.extend({
  company_id: z.string(), is_locked: z.boolean(), locked_at: z.string().nullish(), notes: z.string().nullish(),
}));

export function readPeriodLocks(value: unknown, companyId: string, year: number) {
  const rows = locks.safeParse(value).data;
  if (!rows || rows.some(row => row.company_id !== companyId || row.ejercicio !== year)) {
    throw Error('No se pudieron verificar los cierres del ejercicio para esta empresa.');
  }
  return rows.map(row => ({
    companyId, ejercicio: year, periodo: row.periodo, isLocked: row.is_locked,
    lockedAt: row.locked_at ?? null, notes: row.notes ?? '',
  }));
}
