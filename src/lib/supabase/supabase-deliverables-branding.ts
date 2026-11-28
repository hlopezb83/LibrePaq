import { supabase } from '../supabase';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { getReadOnlyWriteErrorMessage, isReadOnlyWriteBlocked } from '../support-impersonation';

export interface DeliverableBrandingConfig {
  firmName: string;
  preparerName: string;
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  issuanceCity: string;
  logoDataUrl: string;
  accountantNotes: string;
}

export const DEFAULT_DELIVERABLE_CONFIG: DeliverableBrandingConfig = {
  firmName: 'Despacho Contable y Fiscal Integral S.C.',
  preparerName: 'Auxiliar Contable',
  auditorName: 'C.P.C. María Elena Gómez Garza',
  auditorCedula: 'Céd. Prof. 4829103',
  legalRepName: 'Ing. Alejandro Garza Martínez',
  legalRepTitle: 'Representante Legal',
  issuanceCity: 'Monterrey, Nuevo León',
  logoDataUrl: '',
  accountantNotes: ''
};

export function hasAnyDefaultSignature(
  cfg: Pick<
    DeliverableBrandingConfig,
    'firmName' | 'auditorName' | 'auditorCedula' | 'legalRepName'
  >
): boolean {
  return (
    cfg.firmName === DEFAULT_DELIVERABLE_CONFIG.firmName ||
    cfg.auditorName.includes('María Elena Gómez Garza') ||
    cfg.auditorCedula.includes('4829103') ||
    cfg.legalRepName.includes('Alejandro Garza Martínez')
  );
}

const getStorageKey = (companyId: string) => `librepaq_deliverable_config_${companyId}`;

export function readLocalDeliverableBranding(
  companyId: string
): DeliverableBrandingConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_DELIVERABLE_CONFIG };
    const raw = localStorage.getItem(getStorageKey(companyId));
    if (!raw) return { ...DEFAULT_DELIVERABLE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<DeliverableBrandingConfig>;
    return {
      firmName: parsed.firmName || DEFAULT_DELIVERABLE_CONFIG.firmName,
      preparerName: parsed.preparerName || DEFAULT_DELIVERABLE_CONFIG.preparerName,
      auditorName: parsed.auditorName || DEFAULT_DELIVERABLE_CONFIG.auditorName,
      auditorCedula: parsed.auditorCedula || DEFAULT_DELIVERABLE_CONFIG.auditorCedula,
      legalRepName: parsed.legalRepName || DEFAULT_DELIVERABLE_CONFIG.legalRepName,
      legalRepTitle: parsed.legalRepTitle || DEFAULT_DELIVERABLE_CONFIG.legalRepTitle,
      issuanceCity: parsed.issuanceCity || DEFAULT_DELIVERABLE_CONFIG.issuanceCity,
      logoDataUrl: parsed.logoDataUrl || '',
      accountantNotes: parsed.accountantNotes || ''
    };
  } catch {
    return { ...DEFAULT_DELIVERABLE_CONFIG };
  }
}

export function writeLocalDeliverableBranding(
  companyId: string,
  config: DeliverableBrandingConfig
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getStorageKey(companyId), JSON.stringify(config));
  } catch {
    // Ignorar error de cuota en localStorage (ej. logo muy pesado)
  }
}

export function mapSupabaseBrandingRow(
  row: Record<string, unknown>,
  fallback: DeliverableBrandingConfig
): DeliverableBrandingConfig {
  const str = (key: string, fb: string) => {
    const val = row[key];
    return typeof val === 'string' && val.trim().length > 0 ? val : fb;
  };
  return {
    firmName: str('firm_name', fallback.firmName),
    preparerName: str('preparer_name', fallback.preparerName),
    auditorName: str('auditor_name', fallback.auditorName),
    auditorCedula: str('auditor_cedula', fallback.auditorCedula),
    legalRepName: str('legal_rep_name', fallback.legalRepName),
    legalRepTitle: str('legal_rep_title', fallback.legalRepTitle),
    issuanceCity: str('issuance_city', fallback.issuanceCity),
    logoDataUrl:
      typeof row.logo_data_url === 'string'
        ? row.logo_data_url
        : typeof row.logo_url === 'string'
          ? row.logo_url
          : row.logo_data_url === null || row.logo_url === null
            ? ''
            : fallback.logoDataUrl,
    accountantNotes:
      typeof row.notes_text === 'string'
        ? row.notes_text
        : typeof row.accountant_notes === 'string'
          ? row.accountant_notes
          : fallback.accountantNotes
  };
}

const ORG_PRIVATE_KEYS = ['legal_rep_name', 'legal_rep_title', 'notes_text', 'accountant_notes'] as const;

function stripOrgPrivateFields(row: Record<string, unknown>): Record<string, unknown> {
  const clean = { ...row };
  for (const key of ORG_PRIVATE_KEYS) {
    delete clean[key];
  }
  return clean;
}

function hasNonEmptyStr(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

function mergeOrgAndCompanyBranding(
  orgRow: Record<string, unknown>,
  compRow: Record<string, unknown>,
  local: DeliverableBrandingConfig
): DeliverableBrandingConfig {
  const orgBase = mapSupabaseBrandingRow(stripOrgPrivateFields(orgRow), local);
  const compFull = mapSupabaseBrandingRow(compRow, local);
  const orgTs = typeof orgRow.updated_at === 'string' ? Date.parse(orgRow.updated_at) : NaN;
  const compTs = typeof compRow.updated_at === 'string' ? Date.parse(compRow.updated_at) : NaN;
  const isCompNewer = Number.isFinite(compTs) && Number.isFinite(orgTs) && compTs > orgTs;

  const pickInst = (orgVal: string, compVal: string, rawOrg: unknown, rawComp: unknown): string => {
    if (isCompNewer && hasNonEmptyStr(rawComp)) return compVal;
    if (hasNonEmptyStr(rawOrg)) return orgVal;
    return hasNonEmptyStr(rawComp) ? compVal : orgVal;
  };

  const hasOrgLogo = hasNonEmptyStr(orgRow.logo_data_url) || hasNonEmptyStr(orgRow.logo_url);
  const hasCompLogo = hasNonEmptyStr(compRow.logo_data_url) || hasNonEmptyStr(compRow.logo_url);
  const bothDated = Number.isFinite(orgTs) && Number.isFinite(compTs);
  const logoDataUrl =
    isCompNewer && hasCompLogo
      ? compFull.logoDataUrl
      : hasOrgLogo || (bothDated && orgRow.logo_data_url !== undefined)
        ? orgBase.logoDataUrl
        : compFull.logoDataUrl;

  return {
    firmName: pickInst(orgBase.firmName, compFull.firmName, orgRow.firm_name, compRow.firm_name),
    preparerName: pickInst(orgBase.preparerName, compFull.preparerName, orgRow.preparer_name, compRow.preparer_name),
    auditorName: pickInst(orgBase.auditorName, compFull.auditorName, orgRow.auditor_name, compRow.auditor_name),
    auditorCedula: pickInst(orgBase.auditorCedula, compFull.auditorCedula, orgRow.auditor_cedula, compRow.auditor_cedula),
    issuanceCity: pickInst(orgBase.issuanceCity, compFull.issuanceCity, orgRow.issuance_city, compRow.issuance_city),
    logoDataUrl,
    legalRepName: compFull.legalRepName,
    legalRepTitle: compFull.legalRepTitle,
    accountantNotes: compFull.accountantNotes
  };
}

/**
 * Carga la configuración de membrete, firmas, logo y notas del despacho desde Supabase
 * (`despacho_deliverable_branding`) con respaldo automático a localStorage para modo local/demo.
 * Garantiza que usuarios CLIENTE_LECTURA visualicen el membrete real guardado por el despacho.
 */
export async function loadDeliverableBranding(
  companyId: string,
  options?: { organizationId?: string | null }
): Promise<DeliverableBrandingConfig> {
  const local = readLocalDeliverableBranding(companyId);
  if (!companyId || !supabase || isGuestDemoMode()) return local;

  try {
    const compPromise = supabase
      .from('despacho_deliverable_branding')
      .select('*')
      .eq('scope_key', `comp_${companyId}`)
      .eq('company_id', companyId)
      .maybeSingle();

    const orgPromise = options?.organizationId
      ? supabase
          .from('despacho_deliverable_branding')
          .select('*')
          .eq('scope_key', `org_${options.organizationId}`)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null });

    const [{ data: compData, error: compErr }, { data: orgData, error: orgErr }] = await Promise.all([
      compPromise,
      orgPromise
    ]);

    const validComp = !compErr && compData ? (compData as Record<string, unknown>) : null;
    const validOrg = !orgErr && orgData ? (orgData as Record<string, unknown>) : null;

    if (validComp && validOrg) {
      const merged = mergeOrgAndCompanyBranding(validOrg, validComp, local);
      writeLocalDeliverableBranding(companyId, merged);
      return merged;
    }

    if (validComp) {
      const merged = mapSupabaseBrandingRow(validComp, local);
      writeLocalDeliverableBranding(companyId, merged);
      return merged;
    }

    if (validOrg) {
      const merged = mapSupabaseBrandingRow(stripOrgPrivateFields(validOrg), local);
      writeLocalDeliverableBranding(companyId, merged);
      return merged;
    }

    return local;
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
  options?: { isReadOnly?: boolean; organizationId?: string | null; saveAtOrgLevel?: boolean }
): Promise<{ savedToCloud: boolean }> {
  if (isReadOnlyWriteBlocked()) {
    throw new Error(getReadOnlyWriteErrorMessage());
  }
  if (!companyId || options?.isReadOnly) return { savedToCloud: false };

  writeLocalDeliverableBranding(companyId, config);

  if (!supabase || isGuestDemoMode()) {
    return { savedToCloud: false };
  }

  try {
    const orgFields = {
      organization_id: options?.organizationId ?? null,
      firm_name: config.firmName,
      preparer_name: config.preparerName,
      auditor_name: config.auditorName,
      auditor_cedula: config.auditorCedula,
      issuance_city: config.issuanceCity,
      logo_data_url: config.logoDataUrl || null,
      updated_at: new Date().toISOString()
    };
    const companyPrivateFields = {
      legal_rep_name: config.legalRepName,
      legal_rep_title: config.legalRepTitle,
      notes_text: config.accountantNotes || ''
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

    return { savedToCloud: !error && !orgError };
  } catch {
    return { savedToCloud: false };
  }
}
