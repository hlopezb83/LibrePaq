import { z } from 'zod';

export function readStoredValue<T>(text: string, schema: z.ZodType<T>): T | null {
  const input: unknown = JSON.parse(text);
  return schema.safeParse(input).data ?? null;
}

const string = z.string();
const nullable = string.nullable();
const count = z.int().nonnegative();

export const supportSession = z.object({
  companyId: string.min(1), companyName: string, companyRfc: string, ownerEmail: string.optional(), startedAt: string,
});

export const broadcastMessage = z.object({
  id: string, title: string, message: string, type: z.enum(['warning', 'info', 'success']), active: z.boolean(),
  startsAt: string.nullish(), expiresAt: string.nullish(), createdBy: string.nullish(), createdAt: string, updatedAt: string,
});

export const userContact = z.object({
  userId: string, whatsappPhone: nullable.default(null), whatsappHelpRequested: z.boolean().default(false),
  whatsappOptInSatAlerts: z.boolean().default(false), whatsappCapturedAt: nullable.default(null),
  whatsappPromptDismissedAt: nullable.default(null),
});

export const branding = z.record(string, string);

export const payrollSettings = z.object({
  companyId: string, ejercicio: z.int(), periodo: z.int(), stateCode: string, isnRate: z.number(),
  imssPatronal: z.number(), rcv: z.number(), infonavit: z.number(),
}).partial();

export const records69B = z.array(z.object({
  rfc: string.min(1), nombre: string, situacion: z.enum(['PRESUNTO', 'DEFINITIVO', 'DESVIRTUADO', 'FAVORABLE']),
  status: z.enum(['LIMPIO', 'PRESUNTO_EFOS', 'DEFINITIVO_EFOS', 'DESVIRTUADO']),
  fechaOficio: string.optional(), publicacionDof: string.optional(),
})).min(1);

export const meta69B = z.object({
  totalCount: count, cachedCount: count.optional(), isTruncated: z.boolean().optional(), cloudSynced: z.boolean(), updatedAt: string,
});

export const soapRequests = z.array(z.object({
  id: string, companyId: string, idSolicitudSat: string, tipoSolicitud: z.enum(['EMITIDOS', 'RECIBIDOS']),
  fechaInicial: string, fechaFinal: string,
  estadoSolicitud: z.enum(['ACEPTADA', 'EN_PROCESO', 'TERMINADA', 'PARCIAL', 'ERROR_LIMITE', 'ERROR']),
  codigoEstadoSat: string, mensajeSat: string, idPaqueteSat: nullable, cfdisDescargados: count,
  modoEjecucion: z.enum(['SAT_LIVE', 'SANDBOX_CRYPTO']), soapRequestXml: string, soapResponseXml: string, createdAt: string,
}));
