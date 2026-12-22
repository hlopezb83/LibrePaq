import { z } from 'zod';
import { sueldos605ManualInputs, polizaTemplateMovement } from './accounting-json';

export const accountingRuleRecord = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), name: z.string(), matchRfc: z.string().nullable(),
  matchClaveProdServ: z.string().nullable(), matchUsoCfdi: z.string().nullable(),
  direction: z.enum(['EMITIDO', 'RECIBIDO', 'ANY']), operationAccountCode: z.string(),
  isActive: z.boolean().optional(), matchKeyword: z.string().nullable().optional(),
  counterAccountCode: z.string().nullable(), deductiblePct: z.number(), priority: z.number(),
  autoLearned: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
});

export const annualTaxInputs = z.looseObject({
  companyId: z.string().min(1), ejercicio: z.number(), inpcCierreAnterior: z.number(),
  inpcCierreActual: z.number(), cucaInicial: z.number(), aportacionesCapital: z.number(),
  reduccionesCapital: z.number(), cufinInicial: z.number(), dividendosPagados: z.number(),
  ptuPagadaAnterior: z.number(), noDeduciblesManual: z.number(),
  deduccionesPersonales: z.number().optional(), pagosProvisionalesEfectuados: z.number().optional(),
  sueldos605Inputs: sueldos605ManualInputs.nullable().optional(), updatedAt: z.string().optional(),
});

export const inventoryPeriodRecord = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), ejercicio: z.number(), periodo: z.number(),
  initialInventory: z.number(), purchasesFromBalance: z.number(),
  purchasesOverride: z.number().nullable(), effectivePurchases: z.number(), finalInventory: z.number(),
  costOfSales: z.number(), method: z.enum(['ANALITICO', 'PERPETUO']), polizaId: z.string().nullable(),
  updatedAt: z.string().optional(),
});

export const bankN1MatchRecord = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), bankLineId: z.string(), movementId: z.string(),
  matchType: z.enum(['AUTO','MANUAL']).optional(),
  polizaId: z.string(), matchedAmount: z.number(), createdAt: z.string(),
});

export const businessSegment = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), code: z.string(), name: z.string(),
  parentId: z.string().nullable().optional(), isActive: z.boolean(), createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const polizaTemplate = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), name: z.string(),
  tipo: z.enum(['ORDEN', 'INGRESO', 'EGRESO', 'DIARIO']), conceptoDefault: z.string(),
  movementsJson: z.array(polizaTemplateMovement), isActive: z.boolean().optional(),
  createdAt: z.string().optional(), updatedAt: z.string().optional(),
});

export const customInpcEntry = z.looseObject({
  companyId: z.string().min(1), year: z.number(), month: z.number(), inpcValue: z.number(),
  source: z.string().optional(), updatedAt: z.string().optional(),
});

export const fiscalLossCarryforward = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), lossYear: z.number(), originalAmount: z.number(),
  appliedAmount: z.number(), remainingAmount: z.number(),
  inpcFirstUpdateMonth: z.number().nullable().optional(),
  inpcLastApplied: z.number().nullable().optional(), notes: z.string().optional(),
  updatedAt: z.string().optional(),
});
