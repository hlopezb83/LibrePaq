import { supabase } from '../supabase';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { getReadOnlyWriteErrorMessage, isReadOnlyWriteBlocked } from '../support-impersonation';
import { DEFAULT_DELIVERABLE_CONFIG, hasAnyDefaultSignature, readLocalDeliverableBranding, writeLocalDeliverableBranding, type DeliverableBrandingConfig } from '../deliverable-branding';
import { mapSupabaseBrandingRow, stripOrgPrivateFields, mergeOrgAndCompanyBranding } from './supabase-deliverable-settings';
export { mapSupabaseBrandingRow } from './supabase-deliverable-settings';

export {
  DEFAULT_DELIVERABLE_CONFIG,
  hasAnyDefaultSignature,
  readLocalDeliverableBranding,
  writeLocalDeliverableBranding,
  type DeliverableBrandingConfig
};

/**
 * Carga la configuración de membrete, firmas, logo y notas del despacho desde Supabase
 * (`despacho_deliverable_branding`) con respaldo automático a localStorage para modo local/demo.
 * Garantiza que usuarios CLIENTE_LECTURA visualicen el membrete real guardado por el despacho.
 */
export async function loadDeliverableBranding(
  companyId: string,
  options?: { organizationId?: string | null; year?: number; period?: number }
): Promise<DeliverableBrandingConfig> {
  const local = readLocalDeliverableBranding(companyId, options);
  if (!companyId || !supabase || isGuestDemoMode()) return local;

  const hasPeriod = typeof options?.year === 'number' && typeof options?.period === 'number';
  const periodScopeKey = hasPeriod ? `comp_${companyId}_${options!.year}_P${options!.period}` : null;

  try {
    const [
      { data: compData, error: compErr },
      { data: periodData, error: periodErr },
      { data: orgData, error: orgErr }
    ] = await Promise.all([
      supabase.from('despacho_deliverable_branding').select('*').eq('scope_key', `comp_${companyId}`).eq('company_id', companyId).maybeSingle(),
      periodScopeKey
        ? supabase.from('despacho_deliverable_branding').select('*').eq('scope_key', periodScopeKey).eq('company_id', companyId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      options?.organizationId
        ? supabase.from('despacho_deliverable_branding').select('*').eq('scope_key', `org_${options.organizationId}`).maybeSingle()
        : Promise.resolve({ data: null, error: null })
    ]);

    const validComp = !compErr && compData ? (compData as Record<string, unknown>) : null;
    const validPeriod = !periodErr && periodData ? (periodData as Record<string, unknown>) : null;
    const validOrg = !orgErr && orgData ? (orgData as Record<string, unknown>) : null;

    let merged: DeliverableBrandingConfig = local;
    if (validComp && validOrg) merged = mergeOrgAndCompanyBranding(validOrg, validComp, local);
    else if (validComp) merged = mapSupabaseBrandingRow(validComp, local);
    else if (validOrg) merged = mapSupabaseBrandingRow(stripOrgPrivateFields(validOrg), local);

    if (validPeriod) {
      const pNotes = typeof validPeriod.notes_text === 'string'
        ? validPeriod.notes_text
        : typeof validPeriod.accountant_notes === 'string' ? validPeriod.accountant_notes : null;
      if (pNotes !== null) merged = { ...merged, accountantNotes: pNotes };
    }

    if (validComp || validOrg || validPeriod) writeLocalDeliverableBranding(companyId, merged, options);
    return merged;
  } catch {
    return local;
  }
}

/**
 * Persiste el membrete, firmas, cédula, logo y notas del contador en Supabase
 * (`despacho_deliverable_branding`) y en localStorage. Bloquea escritura en modo solo lectura.
 */
export async function saveDeliverableBranding(
  companyId: string,
  config: DeliverableBrandingConfig,
  options?: { isReadOnly?: boolean; organizationId?: string | null; saveAtOrgLevel?: boolean; year?: number; period?: number }
): Promise<{ savedToCloud: boolean }> {
  if (isReadOnlyWriteBlocked()) {
    throw new Error(getReadOnlyWriteErrorMessage());
  }
  if (!companyId || options?.isReadOnly) return { savedToCloud: false };

  writeLocalDeliverableBranding(companyId, config, options);

  if (!supabase || isGuestDemoMode()) {
    return { savedToCloud: false };
  }

  const hasPeriod = typeof options?.year === 'number' && typeof options?.period === 'number';
  const periodScopeKey = hasPeriod ? `comp_${companyId}_${options!.year}_P${options!.period}` : null;

  try {
    const nowIso = new Date().toISOString();
    const orgFields = {
      organization_id: options?.organizationId ?? null,
      firm_name: config.firmName,
      preparer_name: config.preparerName,
      auditor_name: config.auditorName,
      auditor_cedula: config.auditorCedula,
      issuance_city: config.issuanceCity,
      logo_data_url: config.logoDataUrl ? config.logoDataUrl : '',
      updated_at: nowIso
    };
    const companyPrivateFields = {
      legal_rep_name: config.legalRepName,
      legal_rep_title: config.legalRepTitle,
      ...(periodScopeKey ? {} : { notes_text: config.accountantNotes || '' })
    };

    const { error } = await supabase.from('despacho_deliverable_branding').upsert(
      {
        id: `brand_${companyId}`,
        scope_key: `comp_${companyId}`,
        company_id: companyId,
        ...orgFields,
        ...companyPrivateFields
      },
      { onConflict: 'scope_key' }
    );

    let periodError: unknown = null;
    if (!error && periodScopeKey) {
      const { error: upsertPeriodError } = await supabase.from('despacho_deliverable_branding').upsert(
        {
          id: `brand_${companyId}_${options!.year}_P${options!.period}`,
          scope_key: periodScopeKey,
          company_id: companyId,
          notes_text: config.accountantNotes || '',
          updated_at: nowIso
        },
        { onConflict: 'scope_key' }
      );
      periodError = upsertPeriodError ?? null;
    }

    let orgError: unknown = null;
    if (!error && options?.saveAtOrgLevel && options?.organizationId) {
      const { error: upsertOrgError } = await supabase.from('despacho_deliverable_branding').upsert(
        {
          id: `brand_org_${options.organizationId}`,
          scope_key: `org_${options.organizationId}`,
          company_id: null,
          ...orgFields
        },
        { onConflict: 'scope_key' }
      );
      orgError = upsertOrgError ?? null;
    }

    return { savedToCloud: !error && !periodError && !orgError };
  } catch {
    return { savedToCloud: false };
  }
}
