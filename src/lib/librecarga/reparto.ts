import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { fail } from './cuentas';
import type { Movement } from './types';

function dividir(total: number, weights: number[]): number[] {
  const suma = weights.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(suma) || suma <= 0) {
    fail('La distribución requiere importes positivos.');
  }
  // Repartir los centavos restantes por mayor residuo, con desempate por orden de origen.
  const den = BigInt(suma), parts = weights.map((w) => BigInt(total) * BigInt(w));
  const result = parts.map((n) => Number(n / den));
  const orden = parts.map((n, i) => ({ i, residuo: Number(n % den) })).sort((a, b) =>
    b.residuo - a.residuo || a.i - b.i
  );
  const resto = total - result.reduce((a, b) => a + b, 0);
  for (const { i } of orden.slice(0, resto)) result[i] = (result[i] ?? 0) + 1;
  return result;
}

export function splitMovement(row: Movement, weights: number[]): Movement[] {
  const importes = dividir(toCents(row.cargo || row.abono), weights);
  const auxiliares = row.cargoMe || row.abonoMe ? dividir(toCents(row.cargoMe || row.abonoMe), weights) : [];
  return importes.map((centavos, i) => {
    if (!centavos && auxiliares[i]) fail('El reparto dejaría una partida sólo en moneda extranjera.');
    return {
      ...row,
      cargo: row.cargo ? fromCents(centavos) : 0,
      abono: row.abono ? fromCents(centavos) : 0,
      ...(auxiliares.length
        ? {
          cargoMe: row.cargoMe ? fromCents(auxiliares[i] ?? 0) : 0,
          abonoMe: row.abonoMe ? fromCents(auxiliares[i] ?? 0) : 0,
        }
        : {}),
    };
  });
}
