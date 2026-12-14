import { z } from 'zod';

export const sueldos605ManualInputs = z.looseObject({
  interesesHipotecariosD05: z.number(), interesesBancarios614: z.number(),
  isrRetenidoBancos614: z.number(),
  nivelColegiaturaD10: z.enum(['PREESCOLAR', 'PRIMARIA', 'SECUNDARIA', 'PROFESIONAL_TECNICO', 'BACHILLERATO']),
});

export const polizaTemplateMovement = z.looseObject({
  accountCode: z.string(), accountName: z.string().optional(), referencia: z.string().optional(),
  concepto: z.string().optional(), cargoPct: z.number().optional(), abonoPct: z.number().optional(),
  cargoFixed: z.number().optional(), abonoFixed: z.number().optional(),
  businessSegmentId: z.string().nullable().optional(),
});

const templateMovements = z.array(polizaTemplateMovement);

export function readTemplateMovements(raw: unknown) {
  try {
    const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return templateMovements.safeParse(value).data ?? [];
  } catch {
    return [];
  }
}
