import { type DeliverableBrandingConfig } from '../deliverable-branding';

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

export function stripOrgPrivateFields(row: Record<string, unknown>): Record<string, unknown> {
  const clean = { ...row };
  for (const key of ORG_PRIVATE_KEYS) {
    delete clean[key];
  }
  return clean;
}

function hasNonEmptyStr(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

export function mergeOrgAndCompanyBranding(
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
