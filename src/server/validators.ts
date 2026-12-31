import { basicMovement, type BasicMovement } from '../shared/poliza-movements';
import { assertAccountingInvariant } from '../shared/accounting-engine';
import type { AccountFields } from '../shared/types/chart.types';
import type { Company, PolizaType } from '../shared/types';
import { CompanyPayloadSchema, PeriodPayloadSchema, AccountCreatePayloadSchema, AccountUpdatePayloadSchema, PolizaPayloadSchema } from './payload-schemas';
export { CompanyPayloadSchema, PolizaMovementSchema } from './payload-schemas';

export function resolveYearAndPeriod(
  yearParam: string | undefined,
  periodParam: string | undefined,
  company: Company
): { year: number; period: number } {
  const parsedYear = yearParam ? Number(yearParam) : company.currentYear;
  const parsedPeriod = periodParam ? Number(periodParam) : company.currentPeriod;

  const year =
    Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
      ? parsedYear
      : company.currentYear;
  const period =
    Number.isInteger(parsedPeriod) && parsedPeriod >= 1 && parsedPeriod <= 13
      ? parsedPeriod
      : company.currentPeriod;

  return { year, period };
}

export function validateCompanyPayload(raw: unknown) {
  const result = CompanyPayloadSchema.safeParse(raw);
  assertAccountingInvariant(
    result.success,
    'INVALID_COMPANY_PAYLOAD',
    'Razón social y RFC válido (12 caracteres para Persona Moral o 13 para Persona Física) son obligatorios.'
  );
  return result.data;
}

export function validatePeriodPayload(raw: unknown): { currentYear: number; currentPeriod: number } {
  const result = PeriodPayloadSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path[0];
    if (path === 'currentYear') {
      assertAccountingInvariant(false, 'INVALID_YEAR', 'El ejercicio fiscal debe estar entre 2000 y 2100.');
    }
    assertAccountingInvariant(false, 'INVALID_PERIOD', 'El periodo contable debe estar entre 1 (Enero) y 13 (Cierre del Ejercicio).');
  }
  return result.data;
}

export function validateAccountCreatePayload(raw: unknown): AccountFields {
  const result = AccountCreatePayloadSchema.safeParse(raw);
  assertAccountingInvariant(
    result.success,
    'INVALID_ACCOUNT_PAYLOAD',
    'El código y nombre de la cuenta son obligatorios.'
  );
  const { companyId, code, name, parentCode, type, nature, level, isAffectable,
    satGroupCode, currency, initialBalance } = result.data;
  return {
    companyId, code, name, parentCode: parentCode || null, type, nature, level,
    isAffectable: isAffectable ?? level >= 3,
    satGroupCode: satGroupCode || '601.84',
    currency, initialBalance
  };
}

export function validateAccountUpdatePayload(raw: unknown) {
  const result = AccountUpdatePayloadSchema.safeParse(raw);
  assertAccountingInvariant(
    result.success,
    'INVALID_ACCOUNT_UPDATE',
    'El nombre de la cuenta es obligatorio.'
  );
  const { name, satGroupCode, nature, type, currency, initialBalance } = result.data;
  return {
    name, satGroupCode: satGroupCode || '601.84', nature, type,
    ...(currency !== undefined ? { currency } : {}),
    initialBalance
  };
}

export function validatePolizaPayload(raw: unknown): {
  companyId: string;
  tipo: PolizaType;
  fecha: string;
  periodo?: number | null;
  concepto: string;
  cfdiUuid: string | null;
  cfdiUuids?: string[];
  preserveUnlinkedCfdi?: boolean;
  origin: 'MANUAL' | 'ADD_AUTO';
  reversedPolizaId: string | null;
  systemJobKey: string | null;
  movements: BasicMovement[];
} {
  const result = PolizaPayloadSchema.safeParse(raw);
  assertAccountingInvariant(
    result.success,
    'MISSING_POLIZA_CONCEPT',
    'El concepto de la póliza es obligatorio.'
  );
  const data = result.data;
  return {
    companyId: data.companyId,
    tipo: data.tipo,
    fecha: data.fecha.slice(0, 10),
    periodo: data.periodo,
    concepto: data.concepto,
    cfdiUuid: data.cfdiUuid || null,
    cfdiUuids: data.cfdiUuids,
    ...(data.preserveUnlinkedCfdi ? { preserveUnlinkedCfdi: true } : {}),
    origin: data.origin,
    reversedPolizaId: data.reversedPolizaId || null,
    systemJobKey: data.systemJobKey || null,
    movements: data.movements.map(basicMovement)
  };
}

export { buildSatAnexo24Xml } from '../shared/sat-anexo24';
