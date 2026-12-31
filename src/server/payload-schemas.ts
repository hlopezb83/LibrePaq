import { z } from 'zod';
import { account } from '../shared/backup-accounting';
import type { AccountFields } from '../shared/types/chart.types';
import { normalizeAccountInitialBalance } from '../shared/accounting-engine';
import { getTodayLocalIso } from '../shared/date-utils';
import { isValidRfcCalendarDate } from '../shared/engine/rfc-validator';

export const CompanyPayloadSchema = z.object({
  name: z.string().trim().min(2),
  rfc: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (v) =>
        /^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/.test(v) &&
        isValidRfcCalendarDate(v.slice(-9, -3))
    ),
  regimenFiscal: z.string().trim().default('601 - General de Ley Personas Morales'),
  codigoPostal: z.string().trim().default('64000'),
  currentYear: z.number().int().min(2000).max(2100).optional(),
  currentPeriod: z.number().int().min(1).max(13).optional(),
  catalogPreset: z.enum(['SAT_STANDARD', 'RESICO_SIMPLIFIED', 'CUSTOM']).default('SAT_STANDARD'),
  initialBankName: z.string().trim().optional(),
  initialBankAccount: z.string().trim().optional(),
  initialBankBalance: z.number().min(0).optional(),
  createOpeningEntry: z.boolean().default(false),
  fielCerBase64: z.string().trim().optional(),
  fielKeyBase64: z.string().trim().optional(),
  fielPassword: z.string().trim().optional()
});

export const PeriodPayloadSchema = z.object({
  currentYear: z.number().int().min(2000).max(2100),
  currentPeriod: z.number().int().min(1).max(13)
});

const name = z.string().trim().min(1);
const type = account.shape.type.default('GASTOS');
const nature = account.shape.nature.default('DEUDORA');
const satGroupCode = z.string().trim().default('601.84');
const initialBalance = z.number().finite().default(0);

function normalizeBalance<T extends Pick<AccountFields, 'type' | 'initialBalance'>>(data: T): T {
  return { ...data, initialBalance: normalizeAccountInitialBalance(data.initialBalance, data.type) };
}

export const AccountCreatePayloadSchema = z.object({
  companyId: z.string().trim().default('comp_tnn_01'),
  code: z.string().trim().min(1),
  name,
  parentCode: z.string().trim().nullable().optional(),
  type,
  nature,
  level: z.number().int().min(1).max(5).default(3),
  isAffectable: z.boolean().optional(),
  satGroupCode,
  currency: account.shape.currency.default('MXN'),
  initialBalance
}).transform(normalizeBalance);

export const AccountUpdatePayloadSchema = z.object({
  name, satGroupCode, nature, type,
  currency: account.shape.currency.optional(),
  initialBalance
}).transform(normalizeBalance);

export const PolizaMovementSchema = z.object({
  accountId: z.string().trim(),
  referencia: z.string().trim().optional(),
  concepto: z.string().trim().optional(),
  cargo: z.number().min(0).default(0),
  abono: z.number().min(0).default(0),
  cfdiUuid: z.string().trim().nullable().optional()
});

export const PolizaPayloadSchema = z.object({
  preserveUnlinkedCfdi: z.boolean().optional(),
  companyId: z.string().trim().default('comp_tnn_01'),
  tipo: z.enum(['INGRESO', 'EGRESO', 'DIARIO', 'ORDEN']).default('DIARIO'),
  fecha: z.string().default(() => getTodayLocalIso()),
  periodo: z.number().int().min(1).max(13).nullable().optional(),
  concepto: z.string().trim().min(1),
  cfdiUuid: z.string().trim().nullable().optional(),
  cfdiUuids: z.array(z.string().trim()).optional(),
  origin: z.enum(['MANUAL', 'ADD_AUTO']).default('MANUAL'),
  reversedPolizaId: z.string().trim().nullable().optional(),
  systemJobKey: z.string().trim().nullable().optional(),
  movements: z.array(PolizaMovementSchema).default([])
});
