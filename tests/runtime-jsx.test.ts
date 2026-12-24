import { expect, test } from 'bun:test';
import * as ReactRuntime from 'react/jsx-runtime';
import { jsx, jsxs, Fragment } from '../src/lib/jsx-runtime';

test('la compilación de producción usa las referencias originales de React', () => {
  expect(jsx).toBe(ReactRuntime.jsx);
  expect(jsxs).toBe(ReactRuntime.jsxs);
  expect(Fragment).toBe(ReactRuntime.Fragment);
  const element = jsxs(Fragment, { children: [jsx('span', { children: 'Saldo' }), ' MXN'] }, 'corte');
  expect(element.type).toBe(ReactRuntime.Fragment);
  expect(element.key).toBe('corte');
});
