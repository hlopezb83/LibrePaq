import { z } from 'zod';

// Se conservan las tablas opcionales de los exportadores SQLite y Supabase.
const companyId = z.string().min(1);
const periodo = z.int().min(1).max(13);
const updatedAt = z.string().optional();
export const backupExtensions = {
  payrollPeriodSettings: z.array(z.looseObject({
    companyId, ejercicio: z.int(), periodo, stateCode: z.string(), isnRate: z.number(),
    imssPatronal: z.number(), rcv: z.number(), infonavit: z.number(), updatedAt
  })).optional(),
  polizaCfdis: z.array(z.looseObject({
    companyId, id: z.string(), polizaId: z.string(), cfdiUuid: z.string(), createdAt: z.string().optional()
  })).optional(),
  bankReconciliationClosures: z.array(z.looseObject({
    id: z.string(), companyId, accountId: z.string(), ejercicio: z.int(), periodo,
    saldoBancoCierre: z.number(), updatedAt
  })).optional(),
  deliverableBranding: z.array(z.looseObject({
    id: z.string(), scopeKey: z.string(), companyId: companyId.nullish(), organizationId: z.string().nullish(),
    firmName: z.string(), preparerName: z.string(), auditorName: z.string(), auditorCedula: z.string(),
    legalRepName: z.string(), legalRepTitle: z.string(), issuanceCity: z.string(),
    logoDataUrl: z.string().nullish(), notesText: z.string(), updatedAt
  })).optional(),
  polizaPedimentos: z.array(z.looseObject({
    company_id: companyId.nullish(), poliza_id: z.string().min(1)
  })).optional()
};
