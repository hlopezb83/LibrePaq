import { type AdAttributionData, getStoredAdAttribution } from './analytics-attribution';
export { type AdAttributionData, captureAdAttributionOnLanding, getStoredAdAttribution } from './analytics-attribution';

/**
 * LibrePaq Pro - Google Analytics & Google Ads Event & Attribution Engine
 * Envia eventos seguros a GA4 (G-QQFGNPNYNZ) y Google Ads (AW-18538290375) sin bloquear la UI,
 * preservando el clic original de Google Ads (gclid / utm_*) durante redirecciones OAuth.
 */

export const GA_MEASUREMENT_ID = 'G-QQFGNPNYNZ';

export const GOOGLE_ADS_ID = 'AW-18538290375';

export const OFFICIAL_GOOGLE_ADS_SIGNUP_LABEL = 'AdpFCLTsx64dEMe534dF';

export const OFFICIAL_GOOGLE_ADS_SIGNUP_SEND_TO = `${GOOGLE_ADS_ID}/${OFFICIAL_GOOGLE_ADS_SIGNUP_LABEL}`;

const SIGNUP_CONVERSION_SENT_KEY = 'librepaq_gads_signup_sent';

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

export function trackAnalyticsEvent(
  eventName: string,
  params: Record<string, string | number | boolean | null | undefined> = {}
): void {
  try {
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('event', eventName, params);
    }
  } catch (err) {
    console.debug('[Analytics] Error al emitir evento:', err);
  }
}

/**
 * Emite una conversión directa hacia Google Ads (ej. cuando se configure una etiqueta de conversión específica).
 */
export function trackAdsConversion(
  conversionLabel: string,
  value = 0,
  currency = 'MXN',
  transactionId?: string
): void {
  if (!conversionLabel) return;
  const sendTo = conversionLabel.startsWith('AW-')
    ? conversionLabel
    : `${GOOGLE_ADS_ID}/${conversionLabel}`;
  trackAnalyticsEvent('conversion', {
    send_to: sendTo,
    value,
    currency,
    ...(transactionId ? { transaction_id: transactionId } : {})
  });
}

/**
 * Se dispara una sola vez cuando el contador completa su registro real y se crea su Workspace.
 */
export function trackWorkspaceSignupConversion(
  method: string,
  attribution: AdAttributionData | null,
  userId?: string
): void {
  try {
    if (typeof window !== 'undefined' && typeof sessionStorage !== 'undefined') {
      if (sessionStorage.getItem(SIGNUP_CONVERSION_SENT_KEY)) return;
      sessionStorage.setItem(SIGNUP_CONVERSION_SENT_KEY, userId || '1');
    }
  } catch { /* ignore storage errors */ }

  const payload = {
    method,
    acquisition_source: attribution?.source || 'organic_or_direct',
    gclid: attribution?.gclid || undefined,
    utm_source: attribution?.utmSource || undefined,
    utm_campaign: attribution?.utmCampaign || undefined,
    utm_term: attribution?.utmTerm || undefined
  };

  trackAnalyticsEvent('sign_up', payload);
  trackAnalyticsEvent('workspace_created', payload);

  const signupLabel =
    (import.meta.env.VITE_GOOGLE_ADS_SIGNUP_LABEL as string | undefined) ||
    OFFICIAL_GOOGLE_ADS_SIGNUP_LABEL;
  const txId = userId ? `signup_${userId}` : `signup_${Date.now()}`;
  trackAdsConversion(signupLabel, 1.0, 'MXN', txId);
}

export function trackDirectGoogleAdsSignupConversion(method = 'direct'): void {
  const attribution = getStoredAdAttribution();
  trackWorkspaceSignupConversion(method, attribution);
}

/**
 * Se dispara cuando el usuario da de alta su primera empresa en el Workspace.
 */
export function trackFirstCompanyCreatedConversion(params: {
  isDemo: boolean;
  workspace?: string;
  creationFlow: 'express' | 'wizard' | 'xml_autofill' | 'sandbox_demo';
}): void {
  if (params.isDemo || params.creationFlow === 'sandbox_demo') return;
  const txId = params.workspace ? `company_${params.workspace}` : undefined;
  if (txId && typeof window !== 'undefined' && typeof window.gtag === 'function') {
    try {
      const key = `librepaq_ads_sent_${txId}`;
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch { /* El identificador estable también permite deduplicar sin almacenamiento. */ }
  }
  const attribution = getStoredAdAttribution();
  trackAnalyticsEvent('first_company_created', {
    is_demo: params.isDemo,
    creation_flow: params.creationFlow,
    acquisition_source: attribution?.source || 'organic_or_direct',
    gclid: attribution?.gclid || undefined
  });

  const companyLabel = (import.meta.env.VITE_GOOGLE_ADS_COMPANY_LABEL as string | undefined) || '';
  if (companyLabel) {
    trackAdsConversion(companyLabel, 1, 'MXN', txId);
  }
}
