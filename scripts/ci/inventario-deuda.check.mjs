import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkInventory, historicalFloor } from './inventario-deuda.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const current = {
  debt: JSON.parse(read('quality-baseline.json')),
  historical: Number(read('coverage-floor.txt')),
  executable: Number(read('executable-floor.txt')),
};

test('El inventario vigente sigue vacío y los dos umbrales protegen la cobertura', () => {
  checkInventory(current, historicalFloor());
});

test('Agregar una excepción bloquea la validación incluso sin una base previa', () => {
  for (const debt of [{ 'src/a.ts#lines': 1 }, { 'src/a.ts#exports:calcular': 1 }, [], null]) {
    assert.throws(() => checkInventory({ ...current, debt }, 68.71), /inventario/);
  }
});

test('La cobertura histórica conserva las mejoras y la ejecutable mantiene su mínimo', () => {
  const check = (historical, executable) => checkInventory({ debt: {}, historical, executable }, 75);
  check(75, 85);
  check(77, 90);
  for (const value of [74.99, NaN, Infinity, 101]) {
    assert.throws(() => check(value, 90), /histórica/);
  }
  for (const value of [84.99, NaN, Infinity, 101]) {
    assert.throws(() => check(80, value), /ejecutable/);
  }
});
