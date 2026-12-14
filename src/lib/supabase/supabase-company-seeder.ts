import { readRows } from './validated-rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import { type CatalogPreset } from '../../shared/catalogs/base-accounts.seed';
import type { Company } from '../../shared/types';
import { isCiMockRpcFallbackError } from '../supabase';
import { resolveActiveOrganizationId } from './supabase-accounts-helpers';
import { mapSupabaseCompany } from './supabase-mappers';
import { supabaseFielAndSoap } from './supabase-fiel-soap';
import { type CreateCompanyDefaultsInput, buildCompanySeedPayloads } from './supabase-company-defaults';
export { type CreateCompanyDefaultsInput, buildCompanySeedPayloads } from './supabase-company-defaults';

export async function persistOnboardingFielInSupabase(
  input: Pick<CreateCompanyDefaultsInput, 'companyId' | 'fielCerBase64' | 'fielKeyBase64' | 'fielPassword'>
): Promise<void> {
  if (!input.fielCerBase64 || !input.fielKeyBase64) return;
  try {
    if (input.fielPassword) {
      await supabaseFielAndSoap.saveFielCredentials({
        companyId: input.companyId,
        cerBase64: input.fielCerBase64,
        keyBase64: input.fielKeyBase64,
        passphrase: input.fielPassword
      });
    } else {
      console.warn('[Supabase] FIEL omitida en onboarding: se requiere contraseña para cifrar la llave privada.');
    }
  } catch (fielErr) {
    console.warn('[Supabase] Advertencia al persistir FIEL en onboarding:', fielErr);
  }
}

export async function seedCompanyDefaultsInSupabase(
  client: SupabaseClient,
  input: CreateCompanyDefaultsInput
): Promise<void> {
  const payloads = buildCompanySeedPayloads(input);
  const { data: existingRows, error: existingErr } = await client
    .from('accounts')
    .select('code')
    .eq('company_id', input.companyId);
  if (existingErr) throw new Error(`Error verificando cuentas existentes: ${existingErr.message}`);
  const existingCodes = new Set(
    readRows(existingRows ?? []).map((r) => String(r.code ?? '').trim()).filter(Boolean)
  );

  const accountsToInsert = payloads.accounts.filter((a) => !existingCodes.has(String(a.code)));
  for (let i = 0; i < accountsToInsert.length; i += 100) {
    const chunk = accountsToInsert.slice(i, i + 100);
    const { error: seedErr } = await client.from('accounts').insert(chunk);
    if (seedErr) throw new Error(`Error al sembrar lote de cuentas: ${seedErr.message}`);
    for (const row of chunk) existingCodes.add(String(row.code));
  }

  if (payloads.polizas.length > 0) {
    const poliza = payloads.polizas[0]!;
    const polizaId = String(poliza.id);
    const { error: polErr } = await client.from('polizas').insert(poliza);
    if (polErr) throw new Error(`Error creando póliza de apertura: ${polErr.message}`);
    const { error: movErr } = await client.from('poliza_movements').insert(payloads.movements);
    if (movErr) {
      await client.from('polizas').delete().eq('id', polizaId);
      throw new Error(`Error creando movimientos de apertura: ${movErr.message}`);
    }
  }

  await persistOnboardingFielInSupabase(input);
}

export interface CreateCompanyPayloadInput {
  name: string;
  rfc: string;
  regimenFiscal: string;
  codigoPostal: string;
  currentYear?: number;
  currentPeriod?: number;
  catalogPreset?: CatalogPreset;
  replaceBaseCatalog?: boolean;
  initialBankName?: string;
  initialBankAccount?: string;
  initialBankBalance?: number;
  createOpeningEntry?: boolean;
  fielCerBase64?: string;
  fielKeyBase64?: string;
  fielPassword?: string;
  organizationId?: string | null;
}

export async function createCompanyWithSeedInSupabase(
  client: SupabaseClient,
  payload: CreateCompanyPayloadInput
): Promise<Company> {
  const cleanRfc = payload.rfc.trim().toUpperCase().replace(/[^A-Z0-9&Ñ]/g, '');
  const companyId = `comp_${cleanRfc.toLowerCase()}_${Date.now().toString(36)}`;
  const currentYear = payload.currentYear ?? 2026;
  const currentPeriod = payload.currentPeriod ?? 10;
  const { data: authData } = await client.auth.getUser();
  const userId = authData?.user?.id || null;
  const organizationId = await resolveActiveOrganizationId(
    client, userId, payload.organizationId, authData?.user?.user_metadata?.workspace_id
  );
  const companyRow = {
    id: companyId, name: payload.name.trim(), rfc: cleanRfc,
    regimen_fiscal: payload.regimenFiscal.trim(), codigo_postal: payload.codigoPostal.trim(),
    mask_format: 'XXX-XX-XXX', current_year: currentYear, current_period: currentPeriod,
    created_at: new Date().toISOString(), user_id: userId, organization_id: organizationId
  };
  const seedInput: CreateCompanyDefaultsInput = {
    companyId, cleanRfc, name: payload.name, currentYear, currentPeriod,
    catalogPreset: payload.catalogPreset, replaceBaseCatalog: payload.replaceBaseCatalog,
    initialBankName: payload.initialBankName, initialBankAccount: payload.initialBankAccount,
    initialBankBalance: payload.initialBankBalance, createOpeningEntry: payload.createOpeningEntry,
    fielCerBase64: payload.fielCerBase64, fielKeyBase64: payload.fielKeyBase64, fielPassword: payload.fielPassword
  };
  const seedPayloads = buildCompanySeedPayloads(seedInput);

  if (typeof client.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await client.rpc('create_company_with_seed_atomic', {
      p_company: companyRow,
      p_accounts: seedPayloads.accounts,
      p_polizas: seedPayloads.polizas,
      p_movements: seedPayloads.movements
    });
    if (!rpcErr && rpcData) {
      const rawCompany = (rpcData as { company?: Record<string, unknown> }).company ?? companyRow;
      await persistOnboardingFielInSupabase(seedInput);
      return mapSupabaseCompany(rawCompany);
    }
    if (rpcErr && !isCiMockRpcFallbackError(rpcErr)) {
      throw new Error(`Error al registrar empresa en la nube: ${rpcErr.message}`);
    }
  }

  const { data, error } = await client.from('companies').insert(companyRow).select().single();
  if (error) throw new Error(`Error al registrar empresa en la nube: ${error.message}`);

  await seedCompanyDefaultsInSupabase(client, seedInput);
  return mapSupabaseCompany(data);
}
