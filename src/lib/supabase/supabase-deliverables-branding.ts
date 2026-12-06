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
  firmName: 'Despacho Contable y Fiscal',
  preparerName: 'Auxiliar Contable',
  auditorName: 'Contador Público Responsable',
  auditorCedula: 'Céd. Prof. por configurar',
  legalRepName: 'Representante Legal',
  legalRepTitle: 'Representante Legal',
  issuanceCity: 'Ciudad de México',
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
    cfg.firmName === 'Despacho Contable y Fiscal Integral S.C.' ||
    cfg.auditorName === DEFAULT_DELIVERABLE_CONFIG.auditorName ||
    cfg.auditorName.includes('María Elena Gómez Garza') ||
    cfg.auditorCedula === DEFAULT_DELIVERABLE_CONFIG.auditorCedula ||
    cfg.auditorCedula.includes('4829103') ||
    cfg.legalRepName === DEFAULT_DELIVERABLE_CONFIG.legalRepName ||
    cfg.legalRepName.includes('Alejandro Garza Martínez')
  );
}

const getStorageKey = (companyId: string) => `librepaq_deliverable_config_${companyId}`;
const getPeriodNotesKey = (companyId: string, year: number, period: number) =>
  `librepaq_deliverable_notes_${companyId}_${year}_P${period}`;

export function readLocalDeliverableBranding(
  companyId: string,
  options?: { year?: number; period?: number }
): DeliverableBrandingConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_DELIVERABLE_CONFIG };
    const raw = localStorage.getItem(getStorageKey(companyId));
    const parsed = raw ? (JSON.parse(raw) as Partial<DeliverableBrandingConfig>) : {};
    const hasPeriod = typeof options?.year === 'number' && typeof options?.period === 'number';
    const periodNotes = hasPeriod
      ? localStorage.getItem(getPeriodNotesKey(companyId, options!.year!, options!.period!))
      : null;
    return {
      firmName: parsed.firmName || DEFAULT_DELIVERABLE_CONFIG.firmName,
      preparerName: parsed.preparerName || DEFAULT_DELIVERABLE_CONFIG.preparerName,
      auditorName: parsed.auditorName || DEFAULT_DELIVERABLE_CONFIG.auditorName,
      auditorCedula: parsed.auditorCedula || DEFAULT_DELIVERABLE_CONFIG.auditorCedula,
      legalRepName: parsed.legalRepName || DEFAULT_DELIVERABLE_CONFIG.legalRepName,
      legalRepTitle: parsed.legalRepTitle || DEFAULT_DELIVERABLE_CONFIG.legalRepTitle,
      issuanceCity: parsed.issuanceCity || DEFAULT_DELIVERABLE_CONFIG.issuanceCity,
      logoDataUrl: parsed.logoDataUrl || '',
      accountantNotes: periodNotes !== null ? periodNotes : parsed.accountantNotes || ''
    };
  } catch {
    return { ...DEFAULT_DELIVERABLE_CONFIG };
  }
}

export function writeLocalDeliverableBranding(
  companyId: string,
  config: DeliverableBrandingConfig,
  options?: { year?: number; period?: number }
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const hasPeriod = typeof options?.year === 'number' && typeof options?.period === 'number';
    if (hasPeriod) {
      localStorage.setItem(getPeriodNotesKey(companyId, options!.year!, options!.period!), config.accountantNotes || '');
      const prevRaw = localStorage.getItem(getStorageKey(companyId));
      const prevParsed = prevRaw ? (JSON.parse(prevRaw) as Partial<DeliverableBrandingConfig>) : {};
      localStorage.setItem(
        getStorageKey(companyId),
        JSON.stringify({ ...config, accountantNotes: prevParsed.accountantNotes ?? '' })
      );
      return;
    }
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
  const compClearedLogo = compRow.logo_data_url === '' || (compRow.logo_data_url == null && compRow.logo_url === '');
  const orgClearedLogo = orgRow.logo_data_url === '' || (orgRow.logo_data_url == null && orgRow.logo_url === '');
  const bothDated = Number.isFinite(orgTs) && Number.isFinite(compTs);
  const logoDataUrl = isCompNewer
    ? hasCompLogo
      ? compFull.logoDataUrl
      : compClearedLogo
        ? ''
        : hasOrgLogo
          ? orgBase.logoDataUrl
          : ''
    : hasOrgLogo || (bothDated && orgClearedLogo)
      ? orgBase.logoDataUrl
      : hasCompLogo
        ? compFull.logoDataUrl
        : orgBase.logoDataUrl;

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
