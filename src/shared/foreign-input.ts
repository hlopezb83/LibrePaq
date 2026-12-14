import { z } from 'zod';
import type { ForeignNoCfdiPayload } from './cfdi-xml-foreign';

const amount = z.number().nonnegative().refine(n => Number.isSafeInteger(Math.round(n * 100)));
const foreignDocument = z.object({
  companyId: z.string().trim().min(1), isForeignNoCfdi: z.literal(true),
  mode: z.enum(['EXTRANJERO', 'GASTO_SIN_CFDI']).optional(),
  direction: z.enum(['EMITIDO', 'RECIBIDO']).optional(),
  numFactExt: z.string().optional(), taxId: z.string().optional(), country: z.string().optional(),
  counterpartyRfc: z.string().optional(), counterpartyName: z.string().trim().min(1),
  conceptoPrincipal: z.string().trim().min(1), moneda: z.string().trim().min(1).optional(),
  tipoCambio: z.number().positive().optional(), subtotal: amount, ivaTrasladado: amount.optional(),
  isrRetenido: amount.optional(), ivaRetenido: amount.optional(), metodoPago: z.enum(['PUE', 'PPD']).optional(),
  formaPago: z.string().optional(), fecha: z.iso.date().optional(), deductiblePct: z.number().min(0).max(100).optional(),
  tipoOperacionDiot: z.enum(['03', '06', '07', '08', '85']).optional(), exento: z.boolean().optional()
});

export function parseForeignDocument(value: unknown): ForeignNoCfdiPayload | null {
  const parsed = foreignDocument.safeParse(value);
  return parsed.success ? parsed.data : null;
}
