import { bankEligible, bankRegistryEnabled } from '../../shared/bank-registry';
import { z } from 'zod';
import type { Account } from '../../shared/types';
import { getRequiredSupabase } from '../supabase';
import type { Mapping } from './types';

const bank = z.object({
  bankId: z.guid(),
  bank: z.enum(['BASE', 'BBVA']),
  last4: z.string().regex(/^\d{4}$/),
  currency: z.enum(['MXN', 'USD']),
});
const date = z.iso.datetime({ offset: true }).nullable();
const status = z.object({
  pilot: z.boolean(),
  authorized: z.boolean(),
  connected: z.boolean(),
  suspended: z.boolean(),
  paused: z.boolean(),
  queued: z.number().int().nonnegative().nullable(),
  failed: z.number().int().nonnegative().nullable(),
  lastContactAt: date,
  receivedAt: date,
  accounts: z.array(bank).max(100),
});
export type SourceBank = z.infer<typeof bank>;
export type SourceStatus = z.infer<typeof status>;

export async function bankCatalog(company: string, signal: AbortSignal) {
  const { data, error } = await getRequiredSupabase().rpc('erp27_bank_catalog', { p_company: company }).abortSignal(signal);
  if (error) throw Error('No se pudo verificar la comunicación con LibreCarga.');
  return status.parse(data);
}
export const sourceName = (row: SourceBank) => (row.bank === 'BASE' ? 'Banco Base' : row.bank) +
  ' · terminación ' + row.last4 + ' · ' + row.currency;

export function availableAccounts(company: string, row: SourceBank, accounts: Account[], mappings: Mapping[]) {
  const key = 'bank:' + row.bankId;
  const active = bankRegistryEnabled(accounts);
  return accounts.filter(a => (!active || (a.bankEligibility === 'verified' && bankEligible(a) && a.bankSourceId === row.bankId)) &&
    a.companyId === company && a.type === 'ACTIVO' && a.isAffectable &&
    a.currency === row.currency && /^102([.-]|$)/.test(a.code) &&
    !mappings.some(m => m.company_id === company && m.account_id === a.id && m.key !== key));
}
export async function reassignBank(company: string, bank: string, previous: string, next: string, reason: string) {
  const { data, error } = await getRequiredSupabase().rpc('erp27_reassign_bank', {
    p_company: company, p_bank: bank, p_previous: previous, p_next: next, p_reason: reason.trim(),
  });
  if (error) throw Error(error.message);
  return z.object({ revision: z.number().positive(), lines: z.number().int().nonnegative(),
    documents: z.number().int().nonnegative() }).parse(data);
}

export function mappingError(error: Error) {
  if (error.message.includes('LC_BANK_MATCHED')) return 'Hay cruces confirmados. Revisa su reversión autorizada antes de cambiar el auxiliar.';
  if (error.message.includes('LC_BANK_LOCKED')) return 'Hay un periodo cerrado. Consulta al responsable del cierre.';
  if (error.message.includes('LC_BANK_OVERLAP')) return 'Ya existe evidencia en el destino para el mismo periodo. Revisa los originales.';
  if (error.message.includes('LC_BANK_CONFLICT')) return 'La asignación cambió. Actualiza el catálogo antes de volver a elegir.';
  if (error.message.includes('LC_BANK_IN_USE')) return 'Ya hay estados recibidos en este auxiliar. Revisa el historial antes de cambiarlo.';
  if (error.message.includes('LC_BANK_STAFF')) return 'Se requiere autorización del titular del despacho.';
  if (error.message.includes('LC_BANK_OCCUPIED') || error.message.includes('LC_BANK_SHARED')) return 'El auxiliar ya tiene otra equivalencia.';
  return 'No se guardó la equivalencia. Actualiza el catálogo y verifica el vínculo, la cuenta y tu autorización.';
}
