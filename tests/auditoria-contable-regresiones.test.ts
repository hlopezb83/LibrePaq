import { describe, expect, test } from 'bun:test';

// El escenario se revierte en un SAVEPOINT y restaura los transportes en finally.
const runner = './regresion-contable-local.mjs';
const { runCases } = await import(runner);
const cases: { id: string; expected: unknown; actual: unknown }[] = await runCases();

describe('Regresiones de bancos, cartera, flujo, inventarios, activos y SAT', () => {
  test('se ejecutaron todas las comprobaciones', () => {
    expect(cases.length).toBeGreaterThanOrEqual(99);
    expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
  });
  for (const { id, expected, actual } of cases) {
    test(id, () => expect(actual).toEqual(expected));
  }
});
