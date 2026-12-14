const ATTRIBUTION_STORAGE_KEY = 'librepaq_ad_attribution';

export interface AdAttributionData {
  source: 'google_ads' | 'utm' | 'organic_or_direct';
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmTerm?: string;
  utmContent?: string;
  landingPath?: string;
  referrer?: string;
  capturedAt: string;
}

/**
 * Captura parámetros de Google Ads (gclid, gbraid, wbraid) y UTMs al aterrizar en librepaq.com.
 * Se persiste en localStorage para sobrevivir el viaje de ida y vuelta a Google OAuth.
 */
export function captureAdAttributionOnLanding(): AdAttributionData | null {
  if (typeof window === 'undefined') return null;

  try {
    const params = new URLSearchParams(window.location.search);
    const gclid = params.get('gclid')?.trim() || undefined;
    const gbraid = params.get('gbraid')?.trim() || undefined;
    const wbraid = params.get('wbraid')?.trim() || undefined;
    const utmSource = params.get('utm_source')?.trim() || undefined;
    const utmMedium = params.get('utm_medium')?.trim() || undefined;
    const utmCampaign = params.get('utm_campaign')?.trim() || undefined;
    const utmTerm = params.get('utm_term')?.trim() || undefined;
    const utmContent = params.get('utm_content')?.trim() || undefined;

    const isGoogleAds = Boolean(
      gclid ||
        gbraid ||
        wbraid ||
        utmMedium?.toLowerCase() === 'cpc' ||
        utmMedium?.toLowerCase() === 'ppc' ||
        utmSource?.toLowerCase() === 'google_ads'
    );
    const hasAnyUtm = Boolean(utmSource || utmMedium || utmCampaign || utmTerm || utmContent);

    if (isGoogleAds || hasAnyUtm) {
      const record: AdAttributionData = {
        source: isGoogleAds ? 'google_ads' : 'utm',
        gclid,
        gbraid,
        wbraid,
        utmSource,
        utmMedium,
        utmCampaign,
        utmTerm,
        utmContent,
        landingPath: typeof window !== 'undefined' ? window.location.pathname : '/',
        referrer: (typeof document !== 'undefined' ? document.referrer : undefined) || undefined,
        capturedAt: new Date().toISOString()
      };
      localStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(record));
      return record;
    }

    const existing = getStoredAdAttribution();
    if (existing) return existing;

    const organicRecord: AdAttributionData = {
      source: 'organic_or_direct',
      landingPath: typeof window !== 'undefined' ? window.location.pathname : '/',
      referrer: (typeof document !== 'undefined' ? document.referrer : undefined) || undefined,
      capturedAt: new Date().toISOString()
    };
    localStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(organicRecord));
    return organicRecord;
  } catch {
    return null;
  }
}

export function getStoredAdAttribution(): AdAttributionData | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        !('source' in value) || !('capturedAt' in value)) return null;
    const {source, capturedAt} = value;
    if (source !== 'google_ads' && source !== 'utm' && source !== 'organic_or_direct') return null;
    if (typeof capturedAt !== 'string' || !Number.isFinite(Date.parse(capturedAt))) return null;
    const record: AdAttributionData = {source, capturedAt};
    for (const field of [
      'gclid', 'gbraid', 'wbraid', 'utmSource', 'utmMedium', 'utmCampaign',
      'utmTerm', 'utmContent', 'landingPath', 'referrer'
    ] as const) {
      if (!Object.hasOwn(value, field)) continue;
      const item: unknown = Reflect.get(value, field);
      if (typeof item !== 'string') return null;
      record[field] = item;
    }
    return record;
  } catch {
    return null;
  }
}
