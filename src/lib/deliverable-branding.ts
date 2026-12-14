import { branding, readStoredValue } from './storage-contracts';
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

/** Indica si la configuración aún conserva valores genéricos de plantilla. */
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

/** Lee el membrete y notas locales desde `localStorage`. */
export function readLocalDeliverableBranding(
  companyId: string,
  options?: { year?: number; period?: number }
): DeliverableBrandingConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_DELIVERABLE_CONFIG };
    const raw = localStorage.getItem(getStorageKey(companyId));
    const parsed = raw ? (readStoredValue(raw, branding) ?? {}) : {};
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

/** Guarda el membrete y notas locales en `localStorage`. */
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
      const prevParsed = prevRaw ? (readStoredValue(prevRaw, branding) ?? {}) : {};
      localStorage.setItem(
        getStorageKey(companyId),
        JSON.stringify({ ...config, accountantNotes: prevParsed.accountantNotes ?? '' })
      );
      return;
    }
    localStorage.setItem(getStorageKey(companyId), JSON.stringify(config));
  } catch {
    // Ignorar error de cuota en localStorage
  }
}
