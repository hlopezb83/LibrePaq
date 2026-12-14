import assert from 'node:assert/strict';
import test from 'node:test';
import { executable, inventory, validate } from './executable-coverage.mjs';
import { parseLcov } from './line-coverage.mjs';

test('código ausente vale cero, los tipos no inflan la cobertura y las rutas de Windows se normalizan', () => {
  const source = {
    'src/x.ts': 'export const x = 1;',
    'src/types/a.ts': 'export type A = { id: string };\nexport const a = 2;',
    'src/b.ts': 'export interface B {v:number}\nexport type C = B;',
    'src/c.tsx': 'export function Form(){ return <div/>; }',
    'src/d.test.ts': 'throw Error()',
  };
  const stats = parseLcov('SF:src\\x.ts\r\nDA:1,1\r\nend_of_record\nSF:src/x.ts\nDA:1,0\nend_of_record');
  const report = inventory(Object.keys(source), stats, path => source[path]);
  assert.equal(report.total, 3);
  assert.equal(report.covered, 1);
  assert.deepEqual(report.rows.map(r=>r.status), ['medido','ausente','sin instrucciones','ausente']);
  assert.deepEqual([...executable('src/types/a.ts', source['src/types/a.ts'])], [2]);
  assert.throws(()=>inventory([],stats));
});

test('prohíbe rebajar el mínimo, redondear al alza para pasar y aceptar NaN', () => {
  validate(70,70,65);
  assert.throws(()=>validate(75,65,70));
  assert.throws(()=>validate(69.999,70,70));
  assert.throws(()=>validate(70,NaN,65));
});
