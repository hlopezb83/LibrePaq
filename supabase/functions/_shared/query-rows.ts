import { isJsonRecord } from './json-record.ts';

export function queryRows(input: unknown): Record<string, unknown>[] {
  if (input == null) return [];
  if (!Array.isArray(input) || !input.every(isJsonRecord)) throw Error('Formato de filas de consulta inválido.');
  return input;
}

export function rowId(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw Error('La consulta devolvió un identificador inválido.');
  return value;
}

export function optionalText(value: unknown) {
  if (value == null) return null;
  if (typeof value !== 'string') throw Error('La consulta devolvió un valor de texto inválido.');
  return value;
}

export function lockedPeriods(input: unknown) {
  return queryRows(input).map(({ ejercicio, periodo }) => {
    if (typeof ejercicio !== 'number' || !Number.isInteger(ejercicio)
      || typeof periodo !== 'number' || !Number.isInteger(periodo) || periodo < 1 || periodo > 13) {
      throw Error('Candado de periodo inválido.');
    }
    return { ejercicio, periodo };
  });
}
