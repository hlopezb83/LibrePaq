import { z } from 'zod';
import { account } from '../../shared/backup-accounting';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';

const { type, nature, currency } = account.shape;
const amount = z.number().refine(n => Number.isSafeInteger(Math.round(n * 100)));

const importedAccount = z.object({
  code: z.string().trim().min(1), name: z.string().trim().min(1), parentCode: z.string().nullish(),
  type: type.optional(), nature: nature.optional(), satGroupCode: z.string().optional(),
  isAffectable: z.boolean().optional(), initialBalance: amount.optional(),
  currency: currency.optional(), level: z.int().min(1).max(SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL).optional(),
});

const rows = z.array(importedAccount).max(SAFETY_BOUNDS.MAX_CSV_ROWS);
export const accountImports = rows.min(1);
export const catalogReplacement = z.strictObject({ rows, clear: z.boolean().default(false) })
  .refine(({ rows, clear }) => clear === (rows.length === 0))
  .refine(({ rows }) => new Set(rows.map(row => row.code)).size === rows.length);

export const bankLines = z.array(z.object({
  fecha: z.iso.date().optional(), referencia: z.string().optional(), descripcion: z.string().optional(),
  cargoBanco: amount.optional(), abonoBanco: amount.optional(),
})).min(1);

export const counterLinesInput = z.array(z.object({
  accountCode: z.string().trim().min(1), side: z.enum(['CARGO', 'ABONO']).optional(),
  amount: amount.refine(n => n > 0), concepto: z.string().optional(),
})).optional();
