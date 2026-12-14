import assert from 'node:assert/strict';
import test from 'node:test';
import { casts } from './casts.mjs';

test('Los contratos nuevos deben validar las entradas y evitar las conversiones de riesgo', () => {
  for (const expression of ['(JSON.parse(raw)) as Payload', 'data as unknown as Response',
    '(value as unknown)! as Pago', 'rows as Cuenta[]', 'rows as Array<Pago> | null',
    'value as any', 'obj as never', '<Plan[]>data', 'items as readonly number[]']) {
    assert.ok(casts('a.ts','const resultado = '+expression).length, expression);
  }
  for (const expression of ['[] as const', 'JSON.parse(raw)', 'value as unknown', 'x.map(Number)']) {
    assert.deepEqual(casts('a.ts', 'const dato: unknown = '+expression), []);
  }
  assert.deepEqual(casts('a.tsx', '// rows as Cuenta[]\nconst element = <div>as any</div>;'), []);
});
