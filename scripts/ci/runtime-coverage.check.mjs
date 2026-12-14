import assert from 'node:assert/strict';
import test from 'node:test';
import { emitsRuntime, verify } from './line-coverage.mjs';

const file = 'src/shared/engine/contratos.ts';
const contract = [
  "import type { Currency } from './currency';",
  'export interface Amount {',
  '  moneda: Currency;',
  '  centavos: number;',
  '}',
  'export type Balance = readonly Amount[];',
].join('\n');

test('contratos multilínea sin JavaScript no exigen instrumentación', () => {
  assert.equal(emitsRuntime(file, contract), false);
  assert.equal(emitsRuntime(file, 'export type { Amount } from "./otros";'), false);
  assert.equal(emitsRuntime(file, '/* encabezado */'), false);
});

test('un módulo con valor, efecto o código de presentación requiere cobertura', () => {
  for (const statement of [
    'export const saldo = 0;', 'export enum Status { Open }', "import './register';",
    "export { saldo } from './saldos';", 'export function cents(n: number) { return n * 100; }',
  ]) assert.equal(emitsRuntime(file, contract + '\n' + statement), true, statement);
  assert.equal(emitsRuntime('src/vista.tsx', 'export const ui = <span />;'), true);
  assert.throws(() => emitsRuntime(file, 'export type Amount = ;'), /analizar/);
});

test('el lector no acepta un módulo mixto sin instrumentar ni una muestra vacía', () => {
  const sample = 'SF:src/ok.ts\nDA:1,1\nend_of_record';
  const change = [{ file, lines: [1, 2, 3, 4, 5, 6] }];
  assert.equal(verify(sample, change, 80, false, () => contract), 100);
  assert.throws(() => verify(sample, change, 80, false, () => contract + '\nexport const x=1;'), /sin cobertura/);
  assert.throws(() => verify('', change, 0, false, () => contract), /global/);
});
