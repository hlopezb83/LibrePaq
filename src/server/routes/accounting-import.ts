import { z } from 'zod';
import { account } from '../../shared/backup-accounting';

const { type, nature } = account.shape;
const amount = z.number().refine(n => Number.isSafeInteger(Math.round(n * 100)));

export const accountImports = z.array(z.object({
  code: z.string().trim().min(1), name: z.string().trim().min(1), parentCode: z.string().nullish(),
  type: type.optional(), nature: nature.optional(), satGroupCode: z.string().optional(),
  isAffectable: z.boolean().optional(), initialBalance: amount.optional(),
})).min(1);

export const bankLines = z.array(z.object({
  fecha: z.iso.date().optional(), referencia: z.string().optional(), descripcion: z.string().optional(),
  cargoBanco: amount.optional(), abonoBanco: amount.optional(),
})).min(1);

export const counterLinesInput = z.array(z.object({
  accountCode: z.string().trim().min(1), side: z.enum(['CARGO', 'ABONO']).optional(),
  amount: amount.refine(n => n > 0), concepto: z.string().optional(),
})).optional();
