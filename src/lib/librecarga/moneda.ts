// Usar la representación decimal de origen y redondear una sola vez, como
// round(importe * tipo_cambio, 2) sobre numeric. En binario 0.29 * 18.5 queda
// por debajo de 5.365 y puede perder el centavo al convertir a pesos.
function decimal(n: number) {
  const [mantissa = '', exponent = '0'] = Math.abs(n).toString().split('e');
  const [whole = '', fraction = ''] = mantissa.split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length - Number(exponent) };
}

export function mxnCents(amount: number, rate: number) {
  if (!Number.isFinite(amount) || !Number.isFinite(rate) || rate <= 0) {
    throw Error('Importe o paridad fuera de rango.');
  }
  const a = decimal(amount), b = decimal(rate);
  const numerator = a.digits * b.digits, scale = a.scale + b.scale - 2;
  const divisor = 10n ** BigInt(Math.max(0, scale));
  const cents = scale <= 0
    ? numerator * 10n ** BigInt(-scale)
    : (numerator + divisor / 2n) / divisor;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Importe fuera de rango.');
  return amount < 0 ? -Number(cents) : Number(cents);
}

// EquivalenciaDR expresa unidades de la factura por unidad de pago.
// Dividir con decimales exactos evita redondear dos veces al pasar por MXN.
export function paymentCents(amount: number, equivalence: number | undefined) {
  if (!Number.isFinite(amount) || amount <= 0 || !equivalence || !Number.isFinite(equivalence) || equivalence <= 0) {
    throw Error('Verifica el importe y la equivalencia entre las divisas del pago.');
  }
  const a = decimal(amount), b = decimal(equivalence);
  const scale = b.scale - a.scale + 2;
  const numerator = a.digits * 10n ** BigInt(Math.max(0, scale));
  const divisor = b.digits * 10n ** BigInt(Math.max(0, -scale));
  const cents = (numerator + divisor / 2n) / divisor;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Importe fuera de rango.');
  return Number(cents);
}
