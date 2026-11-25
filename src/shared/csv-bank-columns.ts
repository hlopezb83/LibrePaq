export function normalizeHeaderToken(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .trim();
}

export interface BankCsvColumnMap {
  fechaIdx: number;
  refIdx: number;
  descIdx: number;
  cargoIdx: number;
  abonoIdx: number;
  montoIdx: number;
  tipoIdx: number;
}

const TIPO_HEADER_RE = /\b(tipo|naturaleza|signo|indicador|dr cr|cargo abono|abono cargo|debito credito|credito debito)\b/;
const CARGO_HEADER_RE = /\b(cargo|cargos|retiro|retiros|debito|egreso|salida)\b/;
const ABONO_HEADER_RE = /\b(abono|abonos|deposito|depositos|credito|ingreso|entrada)\b/;
const MONTO_HEADER_RE = /\b(monto|importe|cantidad|valor)\b/;

/**
 * Detecta columnas del encabezado. P0-20 (Ronda 16): `cargoIdx`/`abonoIdx` se detectan ANTES que
 * `montoIdx`, de modo que encabezados como `Monto Cargo` / `Monto Abono` o `Importe Cargo` / `Importe Abono`
 * no sean absorbidos por la columna de monto (lo que perdía el cargo y mezclaba signos).
 * Si existen columnas cargo/abono, `montoIdx` y `tipoIdx` se descartan (no se mezclan signos).
 */
export function buildHeaderColumnMap(headerCols: string[]): BankCsvColumnMap | null {
  if (headerCols.length < 3) return null;
  const norm = headerCols.map(normalizeHeaderToken);
  const findIdx = (re: RegExp, skip?: ReadonlySet<number>) =>
    norm.findIndex((h, idx) => !skip?.has(idx) && re.test(h));
  const fechaIdx = findIdx(/\b(fecha|date|fec)\b/);
  const rawTipoIdx = norm.findIndex(
    (h, idx) => idx !== fechaIdx && (h === 'c a' || h === 'ca' || h === 'd c' || h === 'dc' || TIPO_HEADER_RE.test(h))
  );
  const skipBase = new Set([fechaIdx, rawTipoIdx].filter((i) => i >= 0));
  const cargoIdx = findIdx(CARGO_HEADER_RE, skipBase);
  const abonoIdx = findIdx(ABONO_HEADER_RE, new Set([...skipBase, cargoIdx].filter((i) => i >= 0)));
  const hasSplit = cargoIdx >= 0 || abonoIdx >= 0;

  const skipAmount = new Set([...skipBase, cargoIdx, abonoIdx].filter((i) => i >= 0));
  const montoIdx = hasSplit ? -1 : findIdx(MONTO_HEADER_RE, skipAmount);
  const tipoIdx = hasSplit ? -1 : rawTipoIdx;
  const skipCore = new Set([...skipAmount, montoIdx].filter((i) => i >= 0));
  const refIdx = findIdx(/\b(ref|referencia|folio|docto|documento|clave|autorizacion|cheque|operacion)\b/, skipCore);
  const descIdx = findIdx(/\b(concepto|descripcion|detalle|movimiento|leyenda|narrativa)\b/, skipCore);

  const hasAmountOrDesc = hasSplit || montoIdx >= 0 || descIdx >= 0;
  if (fechaIdx < 0 || !hasAmountOrDesc) return null;

  return { fechaIdx, refIdx, descIdx: descIdx >= 0 ? descIdx : refIdx, cargoIdx, abonoIdx, montoIdx, tipoIdx };
}

/**
 * Garantiza `cargo XOR abono`: si ambas columnas traen importe en la misma fila, se netean
 * (cargo - abono) y el residuo queda en un solo lado. Devuelve null si el neto es cero.
 */
export function netCargoAbono(cargoRaw: number, abonoRaw: number): { cargoBanco: number; abonoBanco: number } | null {
  const cargo = Math.round(Math.abs(cargoRaw) * 100);
  const abono = Math.round(Math.abs(abonoRaw) * 100);
  const net = cargo - abono;
  if (net === 0) return null;
  return net > 0 ? { cargoBanco: net / 100, abonoBanco: 0 } : { cargoBanco: 0, abonoBanco: Math.abs(net) / 100 };
}
