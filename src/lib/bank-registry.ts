import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Account } from '../shared/types';
import { getRequiredSupabase } from './supabase';

const currency = z.enum(['MXN', 'USD']);
const last4 = z.string().regex(/^\d{4}$/);
const entry = z.object({
  accountId: z.string().min(1), code: z.string(), name: z.string(), currency: z.string(),
  generic: z.boolean(), status: z.enum(['accredited', 'suspended', 'unverified']),
  bank: z.string().nullable(), last4: last4.nullable(), bankId: z.guid().nullable(),
  validFrom: z.iso.date().nullable(), validTo: z.iso.date().nullable()
});
const snapshot = z.object({
  active: z.boolean(), canManage: z.boolean(), version: z.number().int().nonnegative(),
  accounts: z.array(entry),
  sources: z.array(z.object({ bankId: z.guid(), bank: z.string(), last4, currency }))
});
export type Registry = z.infer<typeof snapshot>;
export type RegistryAccount = z.infer<typeof entry>;
export type BankChange = { reason: string; version: number } & (
  | { action: 'activate' }
  | { action: 'suspend'; accountId: string }
  | { action: 'accredit'; accountId: string; bank: string; last4: string;
      validFrom: string; validTo: string | null; bankId: string | null }
);

export async function bankRegistry(company: string, change?: BankChange, client: SupabaseClient = getRequiredSupabase()) {
  const { action, ...payload } = change ?? { action: 'list' };
  const { data, error } = await client.rpc('bank_registry', {
    p_company: company, p_action: action, p_payload: payload
  });
  if (error) throw new Error('No se pudo verificar el padrón bancario. Actualiza el catálogo y revisa permisos, vigencia y equivalencias.');
  const parsed = snapshot.safeParse(data);
  if (!parsed.success) throw new Error('El padrón devolvió información incompleta. Actualiza antes de continuar.');
  return parsed.data;
}

export function withBankRegistry<T extends Account>(company: string, accounts: T[], registry: Registry): T[] {
  if (accounts.some(a => a.companyId !== company)) throw Error('El catálogo corresponde a otra empresa.');
  if (!registry.active) return accounts;
  const entries = new Map(registry.accounts.map(row => [row.accountId, row]));
  if (entries.size !== registry.accounts.length) throw Error('Hay cuentas repetidas en el padrón.');
  return accounts.map(a => {
    const e = entries.get(a.id);
    const verified = e && !e.generic && e.status === 'accredited' && e.code === a.code &&
      e.currency === a.currency && e.bank && e.last4 && e.validFrom && (!e.validTo || e.validTo >= e.validFrom);
    return {
      ...a, bankRegistered: Boolean(e),
      bankEligibility: verified ? 'verified' : e?.status === 'suspended' ? 'suspended' : 'unverified',
      bankSourceId: verified ? e.bankId ?? undefined : undefined,
      bankValidFrom: verified ? e.validFrom ?? undefined : undefined,
      bankValidTo: verified ? e.validTo ?? undefined : undefined
    };
  });
}

export async function loadBankEligibility<T extends Account>(company: string, accounts: T[], client?: SupabaseClient) {
  if (!accounts.length) return accounts;
  return withBankRegistry(company, accounts, await bankRegistry(company, undefined, client));
}
