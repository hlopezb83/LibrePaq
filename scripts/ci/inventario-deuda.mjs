import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const historicalFloor = base => priorFloor('scripts/ci/coverage-floor.txt', 68.71, base);

export function priorFloor(path, minimum, base = process.env.BASE_SHA) {
  if (!base || /^0+$/.test(base)) return minimum;
  assert.match(base, /^[a-f0-9]{40}$/);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  if (!git('ls-tree', '--name-only', base, '--', path).trim()) return minimum;
  return Math.max(minimum, Number(git('show', base + ':' + path)));
}

export function checkInventory({ debt, historical, executable }, prior) {
  assert.deepEqual(debt, {}, 'El inventario de calidad debe seguir vacío');
  assert.ok(historical >= prior && historical <= 100, 'No se puede reducir la cobertura histórica');
  // executable-coverage.mjs ya impide retroceder frente a la base del PR.
  // Se conserva el mínimo alcanzado incluso al arrancar en una rama sin ese archivo.
  assert.ok(executable >= 85 && executable <= 100, 'Cobertura ejecutable mínima de 85 %');
}
