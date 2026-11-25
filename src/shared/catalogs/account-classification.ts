import type { AccountNature, AccountType } from '../types';

/**
 * Clasifica el rubro contable por prefijo numérico SAT/CONTPAQi,
 * ubicando 402 en INGRESOS y 7xx (RIF) en INGRESOS/GASTOS (nunca ORDEN).
 */
export function inferAccountTypeFromCode(code: string, rawTypeHint?: string): AccountType {
  const hint = (rawTypeHint || '').trim().toUpperCase();
  if (hint && hint !== 'A' && hint !== 'D' && hint !== 'ACREEDORA' && hint !== 'DEUDORA') {
    if (hint === 'ACTIVO' || hint.startsWith('ACT') || /^A[AD]$/.test(hint)) return 'ACTIVO';
    if (hint === 'PASIVO' || hint.startsWith('P')) return 'PASIVO';
    if (hint === 'COSTOS' || hint.startsWith('COSTO')) return 'COSTOS';
    if (hint === 'CAPITAL' || hint.startsWith('C')) return 'CAPITAL';
    if (hint === 'INGRESOS' || hint.startsWith('I')) return 'INGRESOS';
    if (hint === 'GASTOS' || hint.startsWith('E') || hint.startsWith('G')) return 'GASTOS';
    if (hint === 'ORDEN' || hint.startsWith('O')) return 'ORDEN';
  }

  const first = code.trim().charAt(0);
  if (first === '1') return 'ACTIVO';
  if (first === '2') return 'PASIVO';
  if (first === '3') return 'CAPITAL';
  if (first === '4') return 'INGRESOS';
  if (first === '5') return 'COSTOS';
  if (first === '6') return 'GASTOS';
  if (first === '7') {
    const clean3 = code.replace(/[^0-9]/g, '').slice(0, 3);
    return clean3 === '702' || clean3 === '704' ? 'INGRESOS' : 'GASTOS';
  }
  return 'ORDEN';
}

/**
 * Infiere la naturaleza contable respetando excepciones SAT:
 * - 171 (Depreciación acumulada) es ACREEDORA
 * - 402 (Devoluciones/descuentos sobre ventas) es DEUDORA
 * - 702 / 704 (Productos financieros) son ACREEDORA
 */
export function inferAccountNatureFromCode(
  type: AccountType,
  rawNat?: string,
  code?: string
): AccountNature {
  const n = (rawNat || '').trim().toUpperCase();
  if (n === 'D' || n === 'DEUDORA' || n.endsWith('D')) return 'DEUDORA';
  if (n === 'A' || n === 'ACREEDORA' || n.endsWith('A')) return 'ACREEDORA';

  const clean3 = (code || '').replace(/[^0-9]/g, '').slice(0, 3);
  if (clean3 === '171') return 'ACREEDORA';
  if (clean3 === '402') return 'DEUDORA';
  if (clean3 === '702' || clean3 === '704') return 'ACREEDORA';

  return type === 'PASIVO' || type === 'CAPITAL' || type === 'INGRESOS'
    ? 'ACREEDORA'
    : 'DEUDORA';
}
