import type { Account, AccountType } from '../types';

export type PnlBucket =
  | 'INGRESOS'
  | 'COSTOS'
  | 'GASTOS'
  | 'RIF_PRODUCTOS'
  | 'RIF_GASTOS'
  | 'ISR';

export function isPnlAccount({ type }: Pick<Account, 'type'>): boolean {
  return type === 'INGRESOS' || type === 'COSTOS' || type === 'GASTOS';
}

export function getCodePrefixNumber(acc: Pick<Account, 'code' | 'satGroupCode'>): number {
  // Ronda 16 (P1-06): el grupo SAT manda sobre el prefijo del código (catálogos personalizados).
  const satMatch = (acc.satGroupCode || '').trim().match(/^(\d{3})/);
  if (satMatch?.[1]) return Number(satMatch[1]);
  const codeMatch = (acc.code || '').trim().match(/^(\d{3})/);
  return codeMatch?.[1] ? Number(codeMatch[1]) : 0;
}

export function isNonDeductible801Account(
  acc: Pick<Account, 'code' | 'satGroupCode'>
): boolean {
  return (
    acc.code === '801-01-002' ||
    acc.satGroupCode === '601.74' ||
    acc.satGroupCode.startsWith('601.74')
  );
}

export function isIsrExpenseAccount(
  acc: Pick<Account, 'code' | 'satGroupCode'> & { type?: AccountType }
): boolean {
  if (acc.type === 'ORDEN') return false;
  if (isNonDeductible801Account(acc)) return false;
  if (acc.satGroupCode.startsWith('611')) return true;
  if (acc.code.startsWith('801-01-001')) return true;
  return acc.code.startsWith('8') && !acc.satGroupCode.startsWith('601');
}

export function classifyPnlBucket(acc: Pick<Account, 'type' | 'code' | 'satGroupCode'>): PnlBucket {
  if (isIsrExpenseAccount(acc)) return 'ISR';
  if (acc.code.startsWith('702') || acc.satGroupCode.startsWith('702')) return 'RIF_PRODUCTOS';
  if (acc.code.startsWith('701') || acc.satGroupCode.startsWith('701')) return 'RIF_GASTOS';
  if (acc.type === 'INGRESOS') return 'INGRESOS';
  if (acc.type === 'COSTOS') return 'COSTOS';
  return 'GASTOS';
}
